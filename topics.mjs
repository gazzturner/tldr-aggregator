const categories = new Set(['core', 'dotnet', 'engineering', 'ai', 'incident', 'releases', 'community']);
const ai = /\b(?:ai|artificial intelligence|machine learning|large language models?|llms?|generative ai|openai|chatgpt|gpt(?:-?\d+[a-z]?)?|anthropic|claude|copilot|hugging face|llama)\b/i;
const dotnet = /(?<![\w.])\.net\b|\b(?:asp\.net|dotnet|ef core|entity framework|blazor|nuget|fsharp|csharp)\b|\b[cf]#(?!\w)/i;
const incident = /\b(?:post[- ]?mortem|outage|data breach|data leak|incident report|(?:deleted|wiped|leaked|exposed) (?:\w+[ -]){0,4}(?:data(?:base)?s?|records?|secrets?|files?))\b/i;
const hypothetical = /\b(?:prevent(?:ing|ion)?|avoid(?:ing)?|could|might|potential|hypothetical|simulation|drill|how to|what if)\b/i;

export function tagItem(item) {
    const tags = new Set([item.category, ...(item.tags ?? [])].filter(tag => categories.has(tag)));
    // Some feeds supply the article URL as its description. Domains aren't article keywords.
    const text = `${item.title ?? ''}\n${item.description ?? ''}`.replace(/https?:\/\/\S+/gi, ' ');
    if (item.category === 'incident') tags.add('ai');
    if (dotnet.test(text)) tags.add('dotnet');
    if (ai.test(text)) {
        tags.add('ai');
        if (text.split(/[.!?](?=\s)|\n/).some(sentence => ai.test(sentence) && incident.test(sentence) && !hypothetical.test(sentence))) {
            tags.add('incident');
        }
    }
    return [...tags];
}

export function mergeItems(a, b) {
    const [winner, other] = (b.weight ?? 50) > (a.weight ?? 50) ? [b, a] : [a, b];
    return {
        ...winner,
        tags: [...new Set([...tagItem(winner), ...tagItem(other)])],
        sources: [...new Set([winner.source, ...(winner.sources ?? []), other.source, ...(other.sources ?? [])].filter(Boolean))]
    };
}

function rankScore(item, now) {
    const ageHours = Math.max(0, (now - new Date(item.date).getTime()) / 3.6e6);
    return (item.weight ?? 50) + (Number.isFinite(ageHours) ? 40 * Math.exp(-ageHours / 48) : 0);
}

export function recommended(items) {
    const now = Date.now();
    const pending = items.map(item => ({ item, score: rankScore(item, now) })).sort((a, b) => b.score - a.score);
    const result = [];
    while (pending.length) {
        // Prefer at most three cards per source in a rolling ten-card window, and no run over two.
        const recent = new Map();
        for (const { source } of result.slice(-9)) recent.set(source, (recent.get(source) ?? 0) + 1);
        const repeated = result.length >= 2 && result.at(-1).source === result.at(-2).source ? result.at(-1).source : null;
        const breaksRun = ({ item }) => !item.source || item.source !== repeated;
        let next = pending.findIndex(entry => breaksRun(entry) && (recent.get(entry.item.source) ?? 0) < 3);
        if (next < 0) next = pending.findIndex(breaksRun);
        result.push(pending.splice(Math.max(next, 0), 1)[0].item);
    }
    return result;
}

const releaseSource = /(?<!\w)(?:\.NET Runtime|ASP\.NET Core|Entity Framework(?: Core)?|EF Core|EFCore) Releases?\b/i;
const releaseTag = /^https:\/\/github\.com\/dotnet\/(?:runtime|aspnetcore|efcore)\/releases\/tag\/([^/?#]+)/i;
const prerelease = /\b(?:preview|alpha|beta|rc|release candidate)[- .]?\d*\b/i;

export function isPreview(item) {
    if (item.category !== 'releases' && !item.tags?.includes('releases')) return false;
    const tag = releaseTag.exec(item.link ?? '');
    if (tag) return prerelease.test(tag[1]);
    const relevant = [item.source, ...(item.sources ?? [])].some(source => releaseSource.test(source ?? ''));
    return relevant && prerelease.test(item.title ?? '');
}

export function safeLink(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return null;
    try {
        return new URL(value).href;
    } catch {
        return null;
    }
}
