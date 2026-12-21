const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../server');

const sources = ['rss', 'hn', 'devto'].map(format => ({ id: format, format, url: `https://example.invalid/${format}`, limit: 1 }));
async function serve(t, fetchImpl, options = {}) {
    const app = createApp({ sources, fetchImpl, ...options });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
}
const article = { title: 'Title', url: 'https://example.org', created_at: '2025-01-01', published_at: '2025-01-01' };
const rss = '<rss version="2.0"><channel><item><title>First</title><description>Desc</description><link>https://example.org</link><pubDate>Wed, 01 Jan 2025 12:00:00 GMT</pubDate></item><item><title>Second</title></item></channel></rss>';
test('catalogue formats preserve client payloads, apply limits and stamp successful fetches', async t => {
    const bodies = [rss, JSON.stringify({ hits: [article, article] }), JSON.stringify([article, article])];
    const calls = [];
    const get = await serve(t, async (url, options) => {
        calls.push([url, options.redirect]);
        return new Response(bodies.shift());
    }, { now: () => 0 });
    const expected = [{ items: [{ title: 'First', description: 'Desc', link: 'https://example.org', pubDate: 'Wed, 01 Jan 2025 12:00:00 GMT' }] }, { hits: [article] }, [article]];
    for (const { id } of sources) {
        const res = await get(`/api/feeds/${id}`);
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { data: expected.shift(), refreshedAt: new Date(0).toISOString(), stale: false });
    }
    assert.deepEqual(calls, sources.map(s => [s.url, 'error']));
});

test('coalesces refreshes, caches fresh data, serves last success through Retry-After and recovers', async t => {
    let clock = 1000, calls = 0;
    const get = await serve(t, async () => {
        calls++;
        await new Promise(resolve => setTimeout(resolve, 15));
        if (calls === 2) return new Response(null, { status: 429, headers: { 'retry-after': '120' } });
        return Response.json([{ version: calls }]);
    }, { now: () => clock, ttlMs: 100 });
    const feed = async () => (await get('/api/feeds/devto')).json();
    const first = await Promise.all([feed(), feed()]);
    assert.deepEqual(first[0], first[1]);
    assert.deepEqual(await feed(), first[0]);
    assert.equal(calls, 1);
    clock += 101;
    const stale = { ...first[0], stale: true };
    assert.deepEqual(await feed(), stale);
    clock += 119999;
    assert.deepEqual(await feed(), stale);
    assert.equal(calls, 2);
    clock++;
    assert.deepEqual(await feed(), { data: [{ version: 3 }], refreshedAt: new Date(clock).toISOString(), stale: false });
});

test('cold failures back off without returning a fake empty feed', async t => {
    let calls = 0;
    const get = await serve(t, async () => { calls++; return Response.json({ error: 'wrong shape' }); });
    for (let i = 0; i < 2; i++) assert.equal((await get('/api/feeds/hn')).status, 503);
    assert.equal(calls, 1);
});

test('bounds streamed bodies and aborts stalled fetches', async t => {
    const get = await serve(t, async (url, { signal }) => {
        if (url.endsWith('hn')) return Response.json({ hits: [article] });
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }, { maxBytes: 12, timeoutMs: 25 });
    assert.equal((await get('/api/feeds/hn')).status, 503);
    assert.equal((await get('/api/feeds/devto')).status, 503);
});

test('exposes only public assets and refuses proxy inputs without fetching', async t => {
    let calls = 0;
    const get = await serve(t, () => { calls++; throw Error(); });
    for (const path of ['/', '/index.html', '/styles.css', '/script.js', '/config.js']) assert.equal((await get(path)).status, 200, path);
    for (const path of ['/server.js', '/package.json', '/package-lock.json', '/.git/config', '/node_modules/express/package.json', '/README.md', '/api/rss?url=https://example.org', '/api/feeds/unknown', '/api/feeds/https%3A%2F%2Fexample.org', '/api/feeds/hn?url=https://example.org']) assert.ok((await get(path)).status >= 400, path);
    assert.ok((await get('/api/feeds/hn', { method: 'POST' })).status >= 400);
    assert.equal(calls, 0);
});

test('default app serves public assets and resolves every published ID without live upstreams', async t => {
    const catalogue = require('../sources.json');
    const byUrl = new Map(catalogue.map(source => [source.url, source]));
    const requests = [];
    const get = await serve(t, async url => {
        requests.push(url);
        const source = byUrl.get(url);
        if (source.format === 'aiid') return Response.json({result:{data:{incidents:{nodes:[{incident_id:123,title:'Wrongful identification',date:'2026-02-15'}]}}}});
        if (source.format === 'rss') return new Response(rss);
        return Response.json(source.format === 'hn' ? { hits: [article] } : [article]);
    }, { sources: undefined });
    for (const path of ['/library.html', '/topics.mjs', '/sources.json']) assert.equal((await get(path)).status, 200, path);
    assert.deepEqual(await (await get('/sources.json')).json(), catalogue);
    for (const source of catalogue) assert.equal((await get(`/api/feeds/${encodeURIComponent(source.id)}`)).status, 200, source.id);
    assert.deepEqual(requests, catalogue.map(source => source.url));
});
