const express = require('express');
const Parser = require('rss-parser');
const cors = require('cors');
const path = require('node:path');

const parser = new Parser();
const publicAssets = ['index.html', 'library.html', 'script.js', 'topics.mjs', 'config.js', 'styles.css', 'sources.json'];

function retryDelay(value, now) {
    if (!value) return 0;
    if (/^\d+$/.test(value)) return Number(value) * 1000;
    return Math.max(0, (Date.parse(value) || 0) - now);
}

async function loadFeed(source, { fetchImpl, now, timeoutMs, maxBytes }) {
    // The archive index includes historical metadata; only return records within the UI horizon.
    if (source.format === 'aiid') maxBytes = 16 * 1024 * 1024;
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), timeoutMs);
    try {
        const response = await fetchImpl(source.url, {
            signal: control.signal, redirect: 'error',
            headers: { 'User-Agent': 'Dev-News-Aggregator/1.0', Accept: source.format === 'rss' ? 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' : 'application/json' }
        });
        if (!response.ok) {
            const err = new Error('Upstream unavailable');
            err.retryMs = retryDelay(response.headers.get('retry-after'), now());
            throw err;
        }
        if (Number(response.headers.get('content-length')) > maxBytes) throw Error('Feed too large');
        let size = 0;
        const chunks = [];
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > maxBytes) throw Error('Feed too large');
            chunks.push(chunk);
        }
        const text = Buffer.concat(chunks, size).toString('utf8');
        const limit = source.limit ?? 50;
        if (source.format === 'rss') {
            const feed = await parser.parseString(text);
            return { title: feed.title, description: feed.description, items: feed.items.slice(0, limit).map(item => ({
                title: item.title, description: item.contentSnippet || item.content || '', link: item.link,
                pubDate: item.pubDate || item.isoDate, author: item.creator || item.author
            })) };
        }
        const data = JSON.parse(text);
        if (source.format === 'aiid') {
            const nodes = data?.result?.data?.incidents?.nodes;
            if (!Array.isArray(nodes) || !nodes.length) throw Error('Incident archive unavailable');
            const earliest = new Date(now() - 366 * 86400000).toISOString().slice(0,10);
            const valid = nodes.filter(n => Number.isSafeInteger(n?.incident_id) && n.incident_id > 0 && typeof n.title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.date));
            if (!valid.length) throw Error('Unexpected incident archive schema');
            return {items:valid.filter(n => n.date >= earliest).map(n => ({title:n.title, link:'https://incidentdatabase.ai/cite/'+n.incident_id+'/',
                description:'AI Incident Database record #'+n.incident_id+'. See the case and its supporting reports.', pubDate:n.date+'T12:00:00'}))};
        }
        if (source.format === 'hn' && Array.isArray(data?.hits)) return { ...data, hits: data.hits.slice(0, limit) };
        if (source.format === 'devto' && Array.isArray(data)) return data.slice(0, limit);
        throw Error('Unexpected feed format');
    } finally {
        clearTimeout(timer);
        control.abort();
    }
}

// Only one job per catalogue entry can enter this queue, even with many clients.
function limitConcurrency(max) {
    let active = 0;
    const waiting = [];
    return async function run(job) {
        if (active < max) active++;
        else await new Promise(resolve => waiting.push(resolve));
        try { return await job(); }
        finally {
            if (waiting.length) waiting.shift()();
            else active--;
        }
    };
}

function createApp({ sources = require('./sources.json'), fetchImpl = fetch, now = Date.now,
    timeoutMs = 10000, maxBytes = 4 * 1024 * 1024, ttlMs = 5 * 60000 } = {}) {
    const app = express();
    const entries = new Map(sources.map(source => [source.id, { source, nextAttempt: 0, failures: 0 }]));
    const run = limitConcurrency(6);
    async function refresh(entry) {
        try {
            const data = await loadFeed(entry.source, { fetchImpl, now, timeoutMs, maxBytes });
            const timestamp = now();
            entry.good = { data, refreshedAt: new Date(timestamp).toISOString() };
            entry.nextAttempt = timestamp + (entry.source.format === 'aiid' ? 6 * 3600000 : ttlMs);
            entry.failures = 0;
        } catch (err) {
            entry.failures++;
            const delay = Math.min(15 * 60000, 5000 * 2 ** Math.min(entry.failures - 1, 8));
            entry.nextAttempt = now() + Math.max(delay, Math.min(err.retryMs || 0, 86400000));
        }
    }
    app.disable('x-powered-by');
    app.use('/api/feeds', cors({ methods: ['GET'] }));
    app.get('/api/feeds/:id', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const entry = entries.get(req.params.id);
        if (!entry) return res.status(404).json({ error: 'Unknown source' });
        if (req.originalUrl.includes('?')) return res.status(400).json({ error: 'Query parameters are not supported' });
        if (now() >= entry.nextAttempt) {
            entry.pending ??= run(() => refresh(entry)).finally(() => { entry.pending = null; });
            await entry.pending;
        }
        if (entry.good) return res.json({ ...entry.good, stale: entry.failures > 0 });
        res.set('Retry-After', String(Math.max(1, Math.ceil((entry.nextAttempt - now()) / 1000))));
        return res.status(503).json({ error: 'Feed unavailable' });
    });
    for (const asset of publicAssets) {
        app.get(asset === 'index.html' ? ['/', '/index.html'] : `/${asset}`, (req, res) => res.sendFile(path.join(__dirname, asset)));
    }
    app.get('/favicon.ico', (req, res) => res.status(204).end());
    return app;
}

if (require.main === module) {
    const port = process.env.PORT || 3000;
    createApp().listen(port, () => console.log(`Feed server listening on port ${port}`));
}
module.exports = { createApp };
