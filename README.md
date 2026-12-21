# Development News

A personal news reader for .NET, AI, engineering, releases and developer communities. The [source catalogue](sources.json) lists the enabled publishers. The [reference library](library.html) keeps documented incidents, risk references and engineering reading outside the news date filter.

## Run locally

Use Node.js 24 LTS or newer. From this directory:

```sh
npm ci
npm start
```

Open <http://localhost:3000>. The server serves both the page and the feed API. Opening the HTML as a local file does not run the app. For deployment options see [DEPLOYMENT.md](DEPLOYMENT.md).

Run `npm test` for the offline tests. The browser scenario uses Edge or Chromium if available; set `CHROME_BIN` to your browser executable if it isn't detected.

## Reading the feed

- Select topics to see articles matching any of them. Counts reflect the other active filters. Cross-posts keep their contributing publishers and topics. Recommended balances freshness, editorial weights and publisher variety.
- AI Incidents includes dated case records from the [AI Incident Database](https://incidentdatabase.ai/apps/incidents/) and relevant news reports. The badge counts matching cards, not verified harms. Archive cards use the database case date; news cards use publication dates. The archive refreshes every six hours and covers the rolling year. Other feeds only cover their latest publisher-supplied items. Use the library for historical cases with primary sources and evidence. Release previews are hidden unless selected.
- Articles load as sources respond. Expand **Source health and last refresh** to distinguish a quiet publisher from a failed request. A returning browser can display its previous snapshot while fetching. The server caches successful results in memory for five minutes and backs off on failures; its cache resets when it restarts. Browser storage also holds theme and read state. Refresh the page to fetch again.

## Maintain the sources

Edit `sources.json`. Give each entry a unique stable `id`, `name`, direct HTTPS `url`, `format` (`rss`, `hn`, `devto` or the dedicated `aiid` archive adapter), `category` and editorial `weight` (0–100). Use `limit` to cap results and `vendor: true` to label vendor coverage. RSS includes Atom. Verify the final URL returns items; upstream redirects are deliberately rejected. The two Anthropic sources use third-party mirrors. A publisher can block requests from one host even when it works elsewhere.

Restart the server after changing the catalogue. `GET /api/feeds/:id` accepts only catalogue IDs and returns `data`, `refreshedAt` and `stale`. A source with no successful result returns 503 and `Retry-After`; an unknown ID returns 404. Add permanent, sourced reading to `library.html`, not to the live feed list.
