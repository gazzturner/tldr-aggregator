import API_BASE_URL from './config.js';
import { tagItem, mergeItems, recommended, isPreview, safeLink } from './topics.mjs';

const labels = { all: 'All', core: 'Core Dev', dotnet: '.NET', ai: 'AI', incident: 'AI Incidents', engineering: 'Engineering', releases: 'Releases', community: 'Community' };
const prefix = 'development-news:v1:';
const $ = id => document.getElementById(id);
const feeds = new Map();
const categories = new Set();
let articles = [], catalogueError = '', loadingCatalogue = true, renderTimer;
function load(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
function save(key, value) {
    try { localStorage.setItem(key, value); } catch { /* The live feed still works without storage. */ }
}
function json(key) {
    try { return JSON.parse(load(key)); } catch { return null; }
}
const storedRead = json('readArticles');
const read = new Set(Array.isArray(storedRead) ? storedRead.map(safeLink).filter(Boolean) : []);
function el(name, text, className) {
    const node = document.createElement(name);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
}
const clean = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
function parse(data, source) {
    const rows = ['aiid','rss'].includes(source.format) ? data?.items : source.format === 'hn' ? data?.hits : data;
    if (!Array.isArray(rows)) throw Error('Invalid feed');
    return rows.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const title = clean(row.title);
        const description = clean(row.description || row.contentSnippet || row.content || row.url).slice(0, 600);
        const fallback = source.format === 'hn' && /^\d+$/.test(row.objectID) ? `https://news.ycombinator.com/item?id=${row.objectID}` : null;
        const link = safeLink(row.link || row.url || fallback);
        const date = Date.parse(row.pubDate || row.isoDate || row.created_at || row.published_at);
        if (!title || !link || !Number.isFinite(date)) return [];
        return [{title, description, link, date}];
    });
}
function decorate(rows, source) {
    return rows.flatMap(row => {
        if (!row || !safeLink(row.link) || typeof row.title !== 'string' || typeof row.description !== 'string' || !Number.isFinite(row.date)) return [];
        const item = {...row, source:source.name, sources:[source.name], category:source.category, weight:source.weight};
        return [{...item, tags:tagItem(item)}];
    });
}
function installCatalogue(sources) {
    if (!Array.isArray(sources) || !sources.length || sources.some(s => !s || !/^[a-z0-9-]+$/.test(s.id) || typeof s.name !== 'string' || !['rss','hn','devto','aiid'].includes(s.format))) throw Error('Invalid catalogue');
    feeds.clear();
    const selected = $('source-filter').value;
    const options = [new Option('All Sources','all')];
    for (const source of sources) {
        const cached = json(prefix + source.id);
        const good = Array.isArray(cached?.rows) && Number.isFinite(Date.parse(cached.refreshedAt));
        feeds.set(source.id,{source, items:good ? decorate(cached.rows, source) : [], refreshedAt:good ? cached.refreshedAt : null, status:'Refreshing'});
    }
    for (const name of sources.map(s => s.name).sort((a,b)=>a.localeCompare(b))) options.push(new Option(name,name));
    $('source-filter').replaceChildren(...options);
    if (options.some(o => o.value === selected)) $('source-filter').value = selected;
}
async function getJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
}
async function refresh(feed) {
    const {source} = feed;
    try {
        const {data,refreshedAt,stale} = await getJson(`${API_BASE_URL}/api/feeds/${encodeURIComponent(source.id)}`);
        if (!Number.isFinite(Date.parse(refreshedAt)) || typeof stale !== 'boolean') throw Error('Invalid refresh metadata');
        const rows = parse(data, source);
        // Do not replace a more recent local snapshot with an older server fallback.
        if (!feed.refreshedAt || Date.parse(refreshedAt) >= Date.parse(feed.refreshedAt)) {
            feed.items = decorate(rows,source);
            feed.refreshedAt = refreshedAt;
            save(prefix + source.id, JSON.stringify({rows,refreshedAt}));
        }
        feed.status = stale ? 'Stale' : 'Ready';
    } catch { feed.status = 'Failed'; }
    // Coalesce bursts without waiting for the slowest source.
    renderTimer ??= setTimeout(() => { renderTimer = undefined; updateFeeds(); }, 50);
}

// Exact URL matches are cheap on progressive paints. Only the settled snapshot gets a
// fuzzy pass; the inverted word index excludes pairs that cannot possibly overlap.
function mergeCoverage(a, b) {
    return {...mergeItems(a,b), links:[...new Set([...(a.links ?? [a.link]), ...(b.links ?? [b.link])])]};
}
function isRead(item) {
    return (item.links ?? [item.link]).some(link => read.has(link));
}
function deduplicate(items, fuzzy) {
    const byUrl = new Map();
    for (const item of items) {
        const key = item.link.replace(/\/$/, '');
        byUrl.set(key, byUrl.has(key) ? mergeCoverage(byUrl.get(key),item) : item);
    }
    if (!fuzzy) return [...byUrl.values()];
    const groups = [], index = new Map();
    for (const item of byUrl.values()) {
        // Version-only titles from different release projects aren't duplicates.
        const words = new Set((item.tags.includes('releases') || item.category === 'incident') ? [] : item.title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
        const overlaps = new Map();
        for (const word of words) for (const group of index.get(word) ?? []) overlaps.set(group, (overlaps.get(group) ?? 0) + 1);
        const match = [...overlaps].find(([group,n]) => n / (group.size + words.size - n) >= 0.75);
        if (match) { match[0].item = mergeCoverage(match[0].item,item); continue; }
        const group = {item,size:words.size};
        groups.push(group);
        for (const word of words) {
            if (!index.has(word)) index.set(word,[]);
            index.get(word).push(group);
        }
    }
    return groups.map(g=>g.item);
}
function updateFeeds() {
    const entries = [...feeds.values()];
    const pending = entries.filter(f=>f.status==='Refreshing').length;
    const failed = entries.filter(f=>f.status==='Failed').length;
    const stale = entries.filter(f=>f.status==='Stale').length;
    articles = deduplicate(entries.flatMap(f=>f.items), !pending);
    $('feed-status').textContent = [catalogueError, loadingCatalogue && 'Loading sources…', pending && `${pending} refreshing`, failed && `${failed} failed`, stale && `${stale} stale`, `${articles.length} articles`].filter(Boolean).join(' · ');
    $('source-health').replaceChildren(...entries.map(feed => {
        const empty = !feed.items.length && feed.refreshedAt;
        const line = el('li',`${feed.source.name}: ${feed.status}${empty ? ' · empty' : ''}${feed.status==='Failed' && feed.refreshedAt ? ' (cached)' : ''} · Last refresh: `);
        if (feed.refreshedAt) {
            const time = el('time',new Date(feed.refreshedAt).toLocaleString());
            time.dateTime = feed.refreshedAt; line.append(time);
        } else line.append('never');
        return line;
    }));
    render();
}
function card(item,vendors) {
    const node = el('article',null,'news-card' + (isRead(item) ? ' read' : ''));
    const anchor = el('a'); anchor.href = safeLink(item.link); anchor.target='_blank'; anchor.rel='noopener noreferrer';
    for (const tag of item.tags) anchor.append(el('span',labels[tag],`category ${tag}`));
    anchor.append(el('h3',item.title),el('p',item.description.slice(0,160)));
    const attribution = item.sources.map(name => vendors.has(name) ? `${name} (vendor)` : name).join(' · ');
    anchor.append(el('span',`${attribution} · ${new Date(item.date).toLocaleDateString()}`,'meta'));
    const toggle = el('button',isRead(item) ? 'Mark unread' : 'Mark read','read-toggle-btn'); toggle.type='button';
    toggle.setAttribute('aria-label',`${toggle.textContent}: ${item.title}`);
    function setRead(value) {
        for (const link of item.links ?? [item.link]) { if (value) read.add(link); else read.delete(link); }
        save('readArticles',JSON.stringify([...read]));
    }
    anchor.addEventListener('click',()=>{setRead(true); setTimeout(render,0);});
    toggle.addEventListener('click',()=>{setRead(!isRead(item)); render();});
    node.append(anchor,toggle); return node;
}
let explicitDate = false;
function render() {
    const start = new Date(); start.setHours(0,0,0,0); const end = new Date(start); end.setDate(end.getDate()+1); start.setDate(start.getDate()-Number($('date-filter').value)+1);
    const query = $('search-input').value.trim().toLowerCase();
    const source = $('source-filter').value, status = $('read-filter').value;
    const matching = articles.filter(i => i.date<end && ($('preview-filter').checked || !isPreview(i)) &&
        (source==='all' || i.sources.includes(source)) && (status==='all' || isRead(i)===(status==='read')) &&
        (!query || `${i.title} ${i.description}`.toLowerCase().includes(query)));
    const available = matching.filter(i => i.date >= start);
    const counts = {all:available.length};
    for (const item of available) for (const tag of item.tags) counts[tag]=(counts[tag] ?? 0)+1;
    const previewYear = !explicitDate && !categories.has('incident') && $('date-filter').value === '7';
    if (previewYear) {
        const yearStart = new Date(end); yearStart.setDate(yearStart.getDate()-365);
        counts.incident = matching.filter(i=>i.date>=yearStart && i.tags.includes('incident')).length;
    }
    for (const btn of $('categories').children) {
        const key = btn.dataset.category, active = key==='all' ? !categories.size : categories.has(key);
        const archive = feeds.get('aiid');
        const incomplete = key === 'incident' && !archive?.refreshedAt;
        btn.textContent = incomplete && !counts[key] ? labels[key] + (archive?.status === 'Refreshing' || loadingCatalogue ? ' (loading)' : ' (coverage unavailable)') : labels[key] + ' (' + (counts[key] ?? 0) + ')';
        if (key === 'incident' && previewYear && counts[key]) btn.textContent = labels[key] + ' (' + counts[key] + ' past year)';
        btn.setAttribute('aria-pressed',String(active)); btn.classList.toggle('active',active);
    }
    let visible = available.filter(i=>!categories.size || i.tags.some(t=>categories.has(t)));
    const sort = $('sort-filter').value;
    if (sort==='recommended') visible = recommended(visible);
    else visible.sort((a,b)=> sort==='source' ? a.source.localeCompare(b.source) || b.date-a.date : sort==='title' ? a.title.localeCompare(b.title) : sort==='date-asc' ? a.date-b.date : b.date-a.date);
    const vendors = new Set([...feeds.values()].filter(f=>f.source.vendor).map(f=>f.source.name));
    const container = $('news-container');
    const focused = container.contains(document.activeElement) ? document.activeElement : null;
    const focusedLink = focused?.closest('article')?.querySelector('a').href;
    container.replaceChildren(...visible.map(i=>card(i,vendors)));
    if (!visible.length) {
        const pending = loadingCatalogue || [...feeds.values()].some(f=>f.status==='Refreshing');
        const unavailable = !articles.length && (catalogueError || [...feeds.values()].some(f=>f.status==='Failed'));
        container.append(el('p', pending ? 'Loading articles…' : unavailable ? 'Some sources are unavailable. Check source health.' : 'No articles match these filters.','loading'));
    }
    if (focusedLink) {
        const index = visible.findIndex(i=>i.link===focusedLink);
        const target = container.children[Math.max(index,0)]?.querySelector(focused.tagName==='BUTTON'?'button':'a');
        (target ?? $('read-filter')).focus({preventScroll:true});
    }
}
function initControls() {
    for (const key of Object.keys(labels)) {
        const btn = el('button',labels[key],'filter-btn'); btn.type='button'; btn.dataset.category=key;
        btn.onclick=()=>{
            if(key==='all') categories.clear();
            else if(categories.has(key)) categories.delete(key);
            else categories.add(key);
            if (!explicitDate) $('date-filter').value = categories.has('incident') ? '365' : '7';
            render();
        };
        $('categories').append(btn);
    }
    for (const id of ['source-filter','date-filter','sort-filter','read-filter','preview-filter']) $(id).onchange=render;
    $('date-filter').onchange=()=>{ explicitDate=true; render(); };
    $('search-input').oninput=render;
    function theme(dark) {
        document.documentElement.dataset.theme=dark?'dark':'light'; $('theme-toggle').setAttribute('aria-pressed',String(dark));
    }
    theme(load('theme')!=='light');
    $('theme-toggle').onclick=()=>{theme(document.documentElement.dataset.theme!=='dark');save('theme',document.documentElement.dataset.theme);};
    const mobile = matchMedia('(max-width: 768px)');
    function collapse(value) { $('filters').hidden=value; $('mobile-filter-toggle').setAttribute('aria-expanded',String(!value)); }
    collapse(mobile.matches); mobile.onchange=e=>collapse(e.matches);
    $('mobile-filter-toggle').onclick=()=>collapse(!$('filters').hidden);
}
async function init() {
    initControls();
    const incidentView = new URLSearchParams(location.search).get('view') === 'incidents';
    if (incidentView) { categories.add('incident'); $('date-filter').value = '365'; $('sort-filter').value = 'date-desc'; }
    try { installCatalogue(json(prefix+'catalogue')); } catch { /* No usable cached catalogue. */ }
    updateFeeds();
    try {
        const sources = await getJson('./sources.json');
        installCatalogue(sources); save(prefix+'catalogue',JSON.stringify(sources));
    } catch { catalogueError = feeds.size ? 'Using cached source list' : 'Source list unavailable'; }
    if (incidentView && feeds.has('aiid')) $('source-filter').value = feeds.get('aiid').source.name;
    loadingCatalogue=false; updateFeeds();
    for (const feed of feeds.values()) void refresh(feed);
}
init();
