import test from 'node:test';
import assert from 'node:assert/strict';
import { tagItem, mergeItems, recommended, isPreview, safeLink } from '../topics.mjs';

test('keeps source category and recognizes article topics in titles and descriptions', () => {
    for (const category of ['core', 'dotnet', 'engineering', 'ai', 'incident', 'releases', 'community']) {
        assert.deepEqual(tagItem({ category }), category === 'incident' ? ['incident', 'ai'] : [category]);
    }
    const tags = tagItem({ category: 'community', title: 'Serving LLMs', description: 'With C# and ASP.NET Core' });
    assert.deepEqual(new Set(tags), new Set(['community', 'ai', 'dotnet']));
    assert.deepEqual(tagItem({ category: 'core', title: 'Retail chains on example.net', source: 'AI Weekly' }), ['core']);
});

test('incident needs article evidence of an AI event', () => {
    for (const title of ['Postmortem: OpenAI outage', 'AI coding agent deleted production database']) {
        assert.ok(tagItem({ title }).includes('incident'), title);
    }
    for (const title of ['Database outage postmortem', 'Using AI for incident response', 'Preventing AI outages', 'AI risk management']) {
        assert.ok(!tagItem({ title, category: 'ai' }).includes('incident'), title);
    }
});

test('merges repeated duplicates without losing tags, attribution or winner fields', () => {
    const a = Object.freeze({ title: 'C# news', source: 'A', weight: 2, category: 'core', tags: ['engineering'] });
    const b = { title: 'Winner', source: 'B', weight: 9, sources: ['B', 'C'], category: 'ai' };
    const c = { title: 'Tied', source: 'D', weight: 9, category: 'community' };
    const result = mergeItems(mergeItems(a, b), c);
    assert.equal(result.title, 'Winner');
    assert.equal(result.source, 'B');
    assert.deepEqual(result.sources, ['B', 'C', 'A', 'D']);
    assert.deepEqual(new Set(result.tags), new Set(['engineering', 'dotnet', 'ai', 'community', 'core']));
});

test('ranks a copy by recency and weight with stable ties', () => {
    const date = new Date();
    const items = Object.freeze([{ date: new Date(0), weight: 65 }, { date, weight: 60 }, { date, weight: 70 }, { date, weight: 60 }]);
    assert.deepEqual(recommended(items), [items[2], items[1], items[3], items[0]]);
});

test('limits runs to two and one source to three per ten when alternatives exist', () => {
    const heavy = Array.from({ length: 18 }, (_, id) => ({ id, source: 'A', weight: 100 }));
    const others = Array.from({ length: 18 }, (_, i) => ({ source: `B${i}`, weight: 50 }));
    const result = recommended([...heavy, ...others]);
    assert.deepEqual(result.filter(x => x.source === 'A'), heavy);
    assert.equal(new Set(result).size, heavy.length + others.length);
    for (let i = 0; i < 15; i++) {
        assert.ok(result.slice(i, i + 10).filter(x => x.source === 'A').length <= 3);
        assert.ok(result.slice(i, i + 3).some(x => x.source !== 'A'));
    }
});

test('only prerelease versions in relevant release feeds are previews', () => {
    for (const source of ['.NET Runtime Releases', 'ASP.NET Core Releases', 'EF Core Releases']) {
        for (const title of ['v11.0.0-preview.2', 'EF Core 11 RC 1', '11.0.0-rc.1']) {
            assert.equal(isPreview({ category: 'releases', source, title }), true);
        }
        assert.equal(isPreview({ category: 'releases', source, title: 'v10.0.3', description: 'Changes since preview' }), false);
    }
    for (const [category, source] of [['community', '.NET Runtime Releases'], ['releases', 'Node.js Releases']]) {
        assert.equal(isPreview({ category, source, title: 'v11.0.0-preview.2' }), false);
    }
});

test('returns only absolute HTTP(S) links', () => {
    for (const value of ['http://example.org/path', 'https://example.org/?q=abc#link']) assert.equal(safeLink(value), value);
    for (const value of [null, {}, '', '/news', '//example.org', 'not a link', 'javascript:alert(1)', 'data:text/plain,x', 'ftp://example.org']) {
        assert.equal(safeLink(value), null);
    }
});
