import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readLibrary = () => readFileSync(new URL('../library.html', import.meta.url), 'utf8');

test('library has a named page, working fragment targets and a route back to the feed without JavaScript', () => {
    const html = readLibrary();
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<title>[^<]*library/i);
    assert.match(html, /<main\b/);
    assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
    assert.match(html, /<a href="index\.html">[^<]+<\/a>/);
    assert.doesNotMatch(html, /<script\b/i);
    const targets = [...html.matchAll(/href="#([^"]+)"/g)];
    assert.ok(targets.length > 0);
    for (const [, id] of targets) assert.ok(html.includes(`id="${id}"`), id);
});

test('each historical case separates event and publication dates, attributes evidence and identifies affected people', () => {
    const cases = [...readLibrary().matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/g)];
    assert.ok(cases.length >= 2);
    for (const [, entry] of cases) {
        for (const label of ['Event', 'Reported', 'Who was affected', 'Evidence', 'Risk']) {
            assert.ok(entry.includes(`<dt>${label}</dt>`), label);
        }
        assert.ok((entry.match(/<time datetime=/g) ?? []).length >= 2);
        assert.match(entry, /<a href="https:\/\/[^" ]+">[^<]+<\/a>/);
    }
});

test('library links to incident, risk, reliability and archive collections', () => {
    const html = readLibrary();
    for (const name of ['AI Incident Database', 'MIT AI Risk Repository', 'Google SRE', 'Builders’ Library', 'Increment', 'Nick Chapsas']) {
        assert.ok([...html.matchAll(/<a\b[^>]*href="https:\/\/[^" ]+"[^>]*>([^<]+)<\/a>/g)].some(([, text]) => text.includes(name)), name);
    }
});
