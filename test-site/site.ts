/**
 * A small local website used to validate the full workflow (crawl → campaign → tracking → analytics).
 * Includes robots.txt rules, a sitemap index, an orphan page, a broken link, duplicate titles,
 * thin content and missing metadata so every analysis path is exercised.
 */
import express from 'express';
import type { Server } from 'node:http';

export interface TestSite {
  url: string;
  port: number;
  server: Server;
  setTracking: (oteBaseUrl: string | null, siteKey: string | null) => void;
  close: () => Promise<void>;
}

const LOREM_SPICE = `Indian cooking relies on whole and ground spices that are toasted to release their aromatic oils. Garam masala is a warming blend of cardamom, cinnamon, cloves, cumin and black pepper. Turmeric adds an earthy flavour and a golden colour to curry. Fresh spices make a noticeable difference: ground spices lose their aroma within months, so buy small quantities and store them in airtight jars away from heat and light. When you build a curry, start by blooming whole spices in hot oil, then add onions, ginger and garlic before the ground spices and tomatoes.`;

function page(opts: { title?: string; meta?: string; h1: string; body: string; nav?: boolean; extraHead?: string; tracking: string; schema?: unknown }): string {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
${opts.title !== undefined ? `<title>${opts.title}</title>` : ''}
${opts.meta ? `<meta name="description" content="${opts.meta}">` : ''}
<meta name="viewport" content="width=device-width, initial-scale=1">
${opts.schema ? `<script type="application/ld+json">${JSON.stringify(opts.schema)}</script>` : ''}
${opts.extraHead ?? ''}
${opts.tracking}
</head><body>
${opts.nav === false ? '' : `<header><nav><a href="/">Home</a> <a href="/blog/">Blog</a> <a href="/products/garam-masala-blend">Garam Masala</a> <a href="/about">About</a> <a href="/contact">Contact</a></nav></header>`}
<main><h1>${opts.h1}</h1>${opts.body}</main>
<footer><a href="/privacy">Privacy</a> © Spice Route Kitchen</footer>
</body></html>`;
}

export function startTestSite(port = 0): Promise<TestSite> {
  const app = express();
  let tracking = '';
  const t = () => tracking;

  app.get('/robots.txt', (req, res) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send(`User-agent: *\nDisallow: /private/\n\nSitemap: ${origin}/sitemap_index.xml\n`);
  });
  app.get('/sitemap_index.xml', (req, res) => {
    const o = `${req.protocol}://${req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<sitemap><loc>${o}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${o}/sitemap-blog.xml</loc></sitemap></sitemapindex>`);
  });
  app.get('/sitemap-pages.xml', (req, res) => {
    const o = `${req.protocol}://${req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${o}/</loc><lastmod>2026-11-01</lastmod></url><url><loc>${o}/about</loc></url>
<url><loc>${o}/products/garam-masala-blend</loc><lastmod>2026-10-15</lastmod></url><url><loc>${o}/products/turmeric-powder</loc></url>
<url><loc>${o}/private/secret</loc></url></urlset>`);
  });
  app.get('/sitemap-blog.xml', (req, res) => {
    const o = `${req.protocol}://${req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${o}/blog/</loc></url><url><loc>${o}/blog/how-to-make-garam-masala</loc><lastmod>2024-01-10</lastmod></url>
<url><loc>${o}/blog/vegan-curry-recipes</loc><lastmod>2026-09-20</lastmod></url><url><loc>${o}/blog/turmeric-health-guide</loc></url>
<url><loc>${o}/blog/orphan-spice-storage-tips</loc></url></urlset>`);
  });

  app.get('/', (_req, res) =>
    res.send(
      page({
        title: 'Spice Route Kitchen | Fresh Indian Spices & Curry Recipes',
        meta: 'Small-batch Indian spice blends, garam masala and turmeric, plus tested curry recipes and cooking guides from Spice Route Kitchen.',
        h1: 'Fresh Indian spices and curry recipes',
        tracking: t(),
        schema: { '@context': 'https://schema.org', '@type': 'Organization', name: 'Spice Route Kitchen' },
        body: `<p>${LOREM_SPICE}</p><h2>Popular spice blends</h2><p>Our <a href="/products/garam-masala-blend">garam masala blend</a> and <a href="/products/turmeric-powder">turmeric powder</a> are ground weekly.</p>
<h2>Latest recipes</h2><p>Try our <a href="/blog/how-to-make-garam-masala">homemade garam masala guide</a> or <a href="/blog/vegan-curry-recipes">vegan curry recipes</a>.</p>
<p>Partners: <a href="https://example.org/indian-food-resources">Indian food resources</a></p>`,
      }),
    ),
  );
  app.get('/about', (_req, res) =>
    res.send(page({ title: 'About Spice Route Kitchen', meta: 'Spice Route Kitchen is a family spice company sourcing whole spices directly from growers in Kerala and grinding them in small batches.', h1: 'About us', tracking: t(), body: `<p>We started Spice Route Kitchen to bring fresh, small-batch spices to home cooks. ${LOREM_SPICE}</p><p>Read our <a href="/blog/">blog</a>.</p>` })),
  );
  app.get('/blog/', (_req, res) =>
    res.send(
      page({
        title: 'Curry Recipes & Spice Guides | Spice Route Kitchen',
        meta: 'Curry recipes, spice guides and cooking tips.',
        h1: 'Blog',
        tracking: t(),
        body: `<ul><li><a href="/blog/how-to-make-garam-masala">How to make garam masala</a></li><li><a href="/blog/vegan-curry-recipes">Vegan curry recipes</a></li><li><a href="/blog/turmeric-health-guide">Turmeric guide</a></li><li><a href="/old-recipe-page">Old recipe (moved)</a></li></ul>`,
      }),
    ),
  );
  app.get('/blog/how-to-make-garam-masala', (_req, res) =>
    res.send(
      page({
        title: 'How to Make Garam Masala at Home',
        meta: 'A step-by-step guide to making garam masala at home: which whole spices to use, how to toast and grind them, and how to store your blend.',
        h1: 'How to make garam masala at home',
        tracking: t(),
        schema: { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: 'How to make garam masala at home' },
        body: `<p>${LOREM_SPICE}</p><h2>Which whole spices do you need?</h2><p>Garam masala uses cardamom, cinnamon, cloves, cumin, coriander and black pepper. ${LOREM_SPICE}</p>
<h2>How to toast and grind garam masala</h2><p>Toast the whole spices in a dry pan until fragrant, cool them, then grind to a fine powder. ${LOREM_SPICE}</p>
<h2>How should you store garam masala?</h2><p>Store in an airtight jar for up to three months.</p><p>Short on time? Buy our <a href="/products/garam-masala-blend">ready-made garam masala blend</a>.</p>`,
      }),
    ),
  );
  app.get('/blog/vegan-curry-recipes', (_req, res) =>
    res.send(
      page({
        title: 'Vegan Curry Recipes',
        meta: '',
        h1: 'Easy vegan curry recipes',
        tracking: t(),
        body: `<p>Vegan curry recipes with chickpeas, lentils and vegetables. ${LOREM_SPICE} ${LOREM_SPICE}</p><h2>Chickpea curry</h2><p>${LOREM_SPICE}</p><h2>Red lentil dal</h2><p>Season with turmeric and garam masala.</p>`,
      }),
    ),
  );
  app.get('/blog/turmeric-health-guide', (_req, res) =>
    res.send(page({ title: 'Turmeric Guide', meta: 'Turmeric guide.', h1: 'Turmeric guide', tracking: t(), body: '<p>Turmeric is a bright yellow spice used in curry.</p>' })),
  );
  app.get('/blog/orphan-spice-storage-tips', (_req, res) =>
    res.send(page({ title: 'Spice Storage Tips', meta: 'How to store spices so they stay fresh: airtight jars, cool cupboards and buying whole spices.', h1: 'Spice storage tips', tracking: t(), body: `<p>${LOREM_SPICE}</p>` })),
  );
  app.get('/products/garam-masala-blend', (_req, res) =>
    res.send(
      page({
        title: 'Garam Masala Blend | Spice Route Kitchen',
        meta: 'Buy our small-batch garam masala blend, freshly ground every week from whole cardamom, cinnamon, cloves and cumin. Free shipping over £30.',
        h1: 'Garam masala blend',
        tracking: t(),
        schema: { '@context': 'https://schema.org', '@type': 'Product', name: 'Garam masala blend' },
        body: `<p>Price: £6.50 — add to cart. Our garam masala blend is ground weekly. ${LOREM_SPICE}</p><p>See also <a href="/products/turmeric-powder">turmeric powder</a> and <a href="/blog/how-to-make-garam-masala">how to make garam masala</a>.</p>`,
      }),
    ),
  );
  app.get('/products/turmeric-powder', (_req, res) =>
    res.send(page({ title: 'Garam Masala Blend | Spice Route Kitchen', meta: 'Organic turmeric powder from Kerala.', h1: 'Turmeric powder', tracking: t(), body: `<p>Price: £4.00. Buy organic turmeric powder. ${LOREM_SPICE}</p>` })),
  );
  app.get('/contact', (_req, res) => res.send(page({ title: 'Contact', meta: 'Contact Spice Route Kitchen.', h1: 'Contact', tracking: t(), body: '<p>Email us.</p>' })));
  app.get('/privacy', (_req, res) => res.send(page({ title: 'Privacy', meta: 'Privacy policy.', h1: 'Privacy', tracking: t(), body: '<p>Privacy policy.</p>' })));
  app.get('/private/secret', (_req, res) => res.send(page({ title: 'Secret', h1: 'Secret', tracking: t(), body: '<p>Should never be crawled.</p>' })));
  app.use((_req, res) => res.status(404).send(page({ title: 'Not found', h1: 'Not found', tracking: '', body: '<p>404</p>' })));

  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const p = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        url: `http://localhost:${p}`,
        port: p,
        server,
        setTracking: (base, key) => {
          tracking = base && key ? `<script defer src="${base}/t/ote.js" data-site="${key}" data-consent="not-required"></script>` : '';
        },
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
