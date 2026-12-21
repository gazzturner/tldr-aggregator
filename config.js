export const PRODUCTION_API = 'https://tldr-aggregator-api.onrender.com';
export const apiBaseFor = hostname => hostname.endsWith('.github.io') ? PRODUCTION_API : '';
export default apiBaseFor(window.location.hostname);
