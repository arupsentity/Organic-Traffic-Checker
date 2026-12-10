import type { PageRow } from '../analysis/siteAudit.js';
import { titleCase } from '../analysis/text.js';
import { displayTitle, pageKeywords, similarPages, type SiteContext } from './context.js';
import { alternativeTopic, detectIntent, type Intent } from './seo.js';
import { STOPWORDS } from '../analysis/text.js';

export interface ContentIdea {
  title: string;
  intent: Intent;
  format: string;
  supportingTopics: string[];
  headings: string[];
  faqs: string[];
  internalLinks: { url: string; anchor: string; note: string }[];
  priority: 'high' | 'medium' | 'low';
  priorityScore: number;
}

export function generateContentIdeas(ctx: SiteContext, page: PageRow, audience: string | null, existingTitles: Set<string>): ContentIdea[] {
  const year = new Date().getFullYear();
  const kws = pageKeywords(ctx, page, 10);
  const k = kws[0] ?? displayTitle(page, ctx.brand).toLowerCase();
  const clean = kws.slice(1).filter((x) => !x.split(' ').some((w) => STOPWORDS.has(w)));
  const k2 = alternativeTopic(ctx, page, k) ?? '';
  const k3 = clean.find((x) => x.includes(' ') && x !== k2) ?? '';
  const aud = audience?.trim() || 'beginners';
  const K = titleCase(k);
  const pageIntent = detectIntent(page, `${page.title} ${page.h1} ${(page.body_text ?? '').slice(0, 2000)}`).type;
  const sims = similarPages(ctx, page, 3);
  const linkToTarget = { url: page.url, anchor: k, note: 'Link to the campaign page from the introduction and conclusion' };
  const simLinks = sims.map((s) => ({ url: s.page.url, anchor: pageKeywords(ctx, s.page, 1)[0] ?? displayTitle(s.page, ctx.brand), note: 'Related page on your site' }));
  const support = [...new Set([k2, k3, ...kws.slice(3, 7), ...ctx.siteTopics.slice(0, 3)].filter((t) => t && t !== k))].slice(0, 6);

  const templates: Omit<ContentIdea, 'internalLinks' | 'priority' | 'priorityScore'>[] = [
    {
      title: `How to Get Started with ${K}: A Step-by-Step Guide`,
      intent: 'informational',
      format: 'How-to guide (1,500–2,000 words)',
      supportingTopics: support,
      headings: [`What ${k} is (and isn’t)`, `What you need before you start`, `Step 1: …`, `Step 2: …`, `Step 3: …`, `Common mistakes with ${k}`, `Next steps`],
      faqs: [`How long does it take to learn ${k}?`, `What is the first step with ${k}?`, `Do I need special tools for ${k}?`],
    },
    {
      title: `What Is ${K}? A Clear Explanation for ${titleCase(aud)}`,
      intent: 'informational',
      format: 'Explainer / definition article (1,000–1,400 words)',
      supportingTopics: support,
      headings: [`${K} in one sentence`, `Why ${k} matters`, `How ${k} works`, k2 ? `${K} vs ${k2}` : `Examples of ${k}`, `Key terms to know`],
      faqs: [`What is ${k}?`, `Why is ${k} important?`, k2 ? `What is the difference between ${k} and ${k2}?` : `Where is ${k} used?`],
    },
    {
      title: `${Math.min(12, 5 + kws.length)} ${K} Mistakes to Avoid`,
      intent: 'informational',
      format: 'Listicle (1,200 words)',
      supportingTopics: support,
      headings: [`Mistake 1: …`, `Mistake 2: …`, `Mistake 3: …`, `How to fix them`, `Checklist`],
      faqs: [`What is the most common ${k} mistake?`, `How do I avoid problems with ${k}?`],
    },
    {
      title: `Best ${K} Options in ${year}: An Honest Comparison`,
      intent: 'commercial',
      format: 'Comparison guide with criteria table',
      supportingTopics: support,
      headings: [`How we compared ${k} options`, `Criteria that matter`, `Option-by-option breakdown`, `Comparison table`, `Which one is right for you?`],
      faqs: [`What is the best ${k}?`, `How much does ${k} cost?`, `What should I look for in ${k}?`],
    },
    {
      title: `The Complete ${K} Checklist${audience ? ` for ${titleCase(aud)}` : ''}`,
      intent: 'informational',
      format: 'Checklist / downloadable resource',
      supportingTopics: support,
      headings: [`Before you start`, `Essentials`, k2 ? `${titleCase(k2)} checklist` : `Core checklist`, `Advanced tips`, `Printable checklist`],
      faqs: [`What should a ${k} checklist include?`],
    },
    {
      title: k2 ? `${K} vs ${titleCase(k2)}: Which Should You Choose?` : `${K}: Frequently Asked Questions`,
      intent: k2 ? 'commercial' : 'informational',
      format: k2 ? 'Versus article (1,200 words)' : 'FAQ hub page',
      supportingTopics: support,
      headings: k2 ? [`Quick answer`, `What is ${k}?`, `What is ${k2}?`, `Key differences`, `When to choose each`] : [`Basics`, `Costs and options`, `Getting started`, `Troubleshooting`],
      faqs: k2 ? [`Is ${k} better than ${k2}?`, `Can you use ${k} and ${k2} together?`] : [`What is ${k}?`, `How do I start with ${k}?`, `Who is ${k} for?`],
    },
    {
      title: `${K} Ideas and Real Examples`,
      intent: 'informational',
      format: 'Inspiration / examples post with images',
      supportingTopics: support,
      headings: [`Example 1: …`, `Example 2: …`, `Example 3: …`, `What these examples have in common`, `Try it yourself`],
      faqs: [`What are good examples of ${k}?`],
    },
  ];

  const ideas: ContentIdea[] = [];
  for (const tpl of templates) {
    if (existingTitles.has(tpl.title.toLowerCase())) continue;
    const alreadyCovered = ctx.okPages.some((p) => (p.title ?? '').toLowerCase().includes(tpl.title.toLowerCase().split(':')[0]));
    let score = 45 + Math.round(page.promotion_score * 0.25);
    if (tpl.intent === pageIntent) score += 10;
    if (pageIntent === 'transactional' && tpl.intent === 'commercial') score += 12;
    if (pageIntent === 'informational' && tpl.intent === 'informational') score += 5;
    if (alreadyCovered) score -= 30;
    score = Math.max(5, Math.min(100, score));
    ideas.push({
      ...tpl,
      internalLinks: [linkToTarget, ...simLinks],
      priorityScore: score,
      priority: score >= 70 ? 'high' : score >= 50 ? 'medium' : 'low',
    });
  }
  return ideas.sort((a, b) => b.priorityScore - a.priorityScore);
}
