import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const catalogue = () => JSON.parse(readFileSync(new URL('../sources.json', import.meta.url)));

test('catalogue entries use unique slugs and direct HTTPS feed URLs', () => {
    const rows = catalogue();
    for (const key of ['id', 'url', 'name']) assert.equal(new Set(rows.map(s => s[key])).size, rows.length);
    for (const s of rows) {
        assert.match(s.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        assert.ok(s.name.trim());
        assert.equal(new URL(s.url).protocol, 'https:');
        assert.ok(['rss','devto','hn','aiid'].includes(s.format));
        assert.ok(['incident','ai','core','engineering','dotnet','releases','community'].includes(s.category));
        assert.ok(Number.isInteger(s.weight) && s.weight >= 0 && s.weight <= 100);
        if ('limit' in s) assert.ok(Number.isInteger(s.limit) && s.limit > 0);
        if ('vendor' in s) assert.equal(typeof s.vendor, 'boolean');
    }
});

test('editorial decisions retain the independent AI voices and distinguish vendors', () => {
    const byName = new Map(catalogue().map(s => [s.name, s]));
    for (const name of ['Increment Magazine','Nick Chapsas','Reddit r/dotnet','GitHub Engineering','Simon Willison Links']) assert.ok(!byName.has(name), name);
    for (const name of ['Brent Ozar','web.dev','CodeOpinion','Entity Framework Core Releases','Lobsters','Engineering at Meta','The Register AI']) assert.ok(byName.has(name), name);
    assert.equal(byName.get('Microsoft DevBlogs').category, 'core');
    for (const name of ['Anthropic News','Anthropic Engineering','Google AI Blog','Hugging Face Blog']) {
        assert.equal(byName.get(name).vendor, true);
        assert.ok(byName.get('Simon Willison').weight > byName.get(name).weight);
    }
});
