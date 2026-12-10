/** Run the local test website: `npm run test-site` (PORT=4100 OTE_URL=http://localhost:8080 OTE_SITE_KEY=...) */
import { startTestSite } from './site.js';

const site = await startTestSite(Number(process.env.PORT ?? 4100));
if (process.env.OTE_URL && process.env.OTE_SITE_KEY) site.setTracking(process.env.OTE_URL, process.env.OTE_SITE_KEY);
console.log(`Test site running at ${site.url}${process.env.OTE_SITE_KEY ? ' (tracking snippet installed)' : ''}`);
