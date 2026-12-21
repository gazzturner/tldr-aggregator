import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const browser = [process.env.CHROME_BIN, '/usr/bin/chromium', '/usr/bin/google-chrome',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(path => path && existsSync(path));

// Run inside an isolated browser profile. Reload with the catalogue unresolved to verify first paint from storage.
function scenario() {
    const $ = selector => document.querySelector(selector);
    const cards = () => [...document.querySelectorAll('.news-card')];
    const check = (condition, message) => { if (!condition) throw Error(message); };
    const wait = async (predicate, message) => {
        for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 10)); }
        throw Error(message);
    };
    const select = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
    const date = new Date().toISOString();
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate()-1);
    const link = 'https://example.org/story';
    const sources = [ ['first','Vendor','rss','engineering'], ['second','HN','hn','community'],
        ['release','.NET Runtime Releases','devto','releases'], ['empty','Empty feed','rss','core'], ['aiid','AI Incident Database','aiid','incident']
    ].map(([id,name,format,category], i) => ({id,name,format,category,weight:90-i,vendor:i===0}));
    const later = Promise.withResolvers();
    const secondRun = sessionStorage.phase === 'reload';
    window.fetch = async input => {
        const path = new URL(input, location.href).pathname;
        if (path === '/project/sources.json') { if (secondRun) await later.promise; return Response.json(sources); }
        const id = path.split('/').pop();
        if (path !== '/api/feeds/'+id || !sources.some(s => s.id===id)) throw Error('Unexpected request: '+path);
        if (secondRun && id==='first') return new Response(null,{status:503});
        if (!secondRun && id==='second') await later.promise;
        const data = {first:{items:[{title:'AI outage in .NET',link,pubDate:date,description:'<img src=x>details'},
            {title:'Invalid',link:'javascript:void(0)',pubDate:date}]}, second:{hits:[{title:'Same report',url:link,created_at:date}]},
            release:[{title:'v12 preview',url:'https://github.com/dotnet/runtime/releases/tag/v12-preview.1',published_at:yesterday.toISOString()}], empty:{items:[]}, aiid:{items:[30,390].map(days=>({title:'Wrongful identification '+days,link:'https://incidentdatabase.ai/cite/'+days+'/',pubDate:new Date(Date.now()-days*86400000).toISOString()}))}}[id];
        return Response.json({data,refreshedAt:date,stale:id==='release'});
    };
    addEventListener('DOMContentLoaded',async () => {
        try {
            await wait(()=>cards().some(c=>c.textContent.includes('AI outage')), 'No progressive or cached first paint');
            if (secondRun) {
                check($('.news-card.read') && document.documentElement.dataset.theme==='light','Preferences not restored');
                later.resolve();
                await wait(()=>/Vendor: Failed \(cached\)/i.test($('#source-health').textContent),'Missing failed refresh');
                check(cards().length===1 && $('#source-health time'),'Last-good feed or timestamp lost');
                document.body.dataset.result='pass'; return;
            }
            check(cards().length===1 && !$('article img') && !$('a[href^="javascript:"]'),'Unsafe or unexpected card');
            later.resolve();
            await wait(()=>cards()[0]?.textContent.includes('HN'),'Missing merged attribution');
            for (const label of ['Vendor','AI','Incident','.NET']) check(cards()[0].textContent.includes(label),label);
            check($('[data-category="incident"]').textContent.includes('2 past year'),'Missing archive count before the first click');
            $('[data-category="incident"]').click();
            check($('#date-filter').value==='365', 'Sidebar did not open the incident year from the default view');
            check(cards().length===2 && cards().some(c=>c.textContent.includes('Wrongful identification 30')), 'Missing dated incident from archive');
            check(!cards().some(c=>c.textContent.includes('390')) && $('[data-category="incident"]').textContent.endsWith('(2)'), 'Year range or badge incorrect');
            $('[data-category="all"]').click(); check($('#date-filter').value==='7','Weekly home view not restored');
            select('#date-filter','1'); $('[data-category="incident"]').click();
            check($('#date-filter').value==='1' && cards().length===1,'Explicit date range was overridden');
            $('[data-category="all"]').click(); select('#date-filter','7');
            select('#source-filter','HN'); check(cards().length===1,'Merged source filter'); select('#source-filter','all');
            check(/Empty feed: Ready · empty/i.test($('#source-health').textContent),'Missing empty health');
            check(/stale/i.test($('#source-health').textContent),'Missing stale health');
            $('#preview-filter').click(); check(cards().length===2,'Preview opt-in'); $('#preview-filter').click();
            const button = $('.read-toggle-btn'); check(button.parentNode===cards()[0].querySelector('a').parentNode,'Read control nested'); button.click();
            select('#read-filter','unread'); check(!cards().length,'Unread filter'); select('#read-filter','all');
            $('#theme-toggle').click(); sessionStorage.phase='reload'; location.reload();
        } catch(e) { document.body.dataset.result='error: '+e.message; }
    });
}

test('browser: progressive feed, merged topics, controls, offline cache and health', {skip:!browser && 'Set CHROME_BIN to Chromium or Chrome'}, async t => {
    const root = new URL('../', import.meta.url);
    const server = createServer(async (req,res)=>{
        const name = req.url.split('/').pop();
        if (!['index.html','script.js','config.js','styles.css','topics.mjs'].includes(name)) {res.writeHead(404).end();return;}
        let body = await readFile(new URL(name,root),'utf8');
        if(name==='index.html') body=body.replace('<head>',`<head><script>(${scenario.toString()})();</script>`);
        res.setHeader('Content-Type',name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'application/javascript');res.end(body);
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); t.after(()=>server.close());
    const profile=await mkdtemp(join(tmpdir(),'feed-browser-')); t.after(()=>rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
    const {stdout}=await promisify(execFile)(browser,['--headless','--disable-gpu','--no-sandbox','--no-first-run','--disable-background-networking',`--user-data-dir=${profile}`,'--virtual-time-budget=10000','--dump-dom',`http://127.0.0.1:${server.address().port}/project/index.html`],{timeout:45000,maxBuffer:2**20});
    assert.equal(stdout.match(/data-result="([^"]+)"/)?.[1],'pass');
});
