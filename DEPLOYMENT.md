# Deployment

## Single service (Render)

The Express app serves the frontend and the feed API together. Use the included `render.yaml` or configure a Node web service with `npm install` as the build command and `npm start` as the start command. Use Node.js 24 LTS or newer. Render supplies `PORT`; the local default is 3000. Visit the service URL to read the site. No frontend API URL override is needed for same-origin hosting.

## GitHub Pages frontend with Render API

Publish the frontend from the repository root. On `*.github.io`, `config.js` uses `PRODUCTION_API`, currently `https://tldr-aggregator-api.onrender.com`. Change this constant if the service URL changes. If you use a custom frontend domain separate from the API, add that hostname to `apiBaseFor` in `config.js`.

Publish the server and frontend from the same revision: the frontend catalogue IDs must match the server catalogue, and the former `/api/rss?url=…` route is no longer available. If publishing separately, coordinate the rollout. The static reference library does not need the feed service.

## Check a deployment

Open `/api/feeds/brent-ozar` on the API host and check for a dated payload. Open the frontend and expand **Source health and last refresh**. An unavailable publisher should not prevent other feeds from loading. On hosts that suspend idle services the first fetch can take longer. Cached browser results can still appear while the service wakes up.
