import type { DB } from '../db.js';
import type { PageRow } from '../analysis/siteAudit.js';
import { displayTitle, pageKeywords, similarPages, type SiteContext } from './context.js';

export interface InternalRec {
  type: 'orphan_page' | 'weak_inbound' | 'few_outbound' | 'related_content' | 'navigation' | 'content_cluster' | 'broken_link' | 'cross_link';
  pageId: number | null;
  targetPageId: number | null;
  title: string;
  detail: string;
  suggestion: string;
  priority: 'high' | 'medium' | 'low';
}

export function buildInternalRecs(db: DB, ctx: SiteContext, selected: PageRow[]): InternalRec[] {
  const recs: InternalRec[] = [];
  const linkPairs = new Set(
    (db.prepare('SELECT from_page_id, to_page_id FROM links WHERE website_id = ? AND to_page_id IS NOT NULL').all(ctx.site.id) as { from_page_id: number; to_page_id: number }[]).map(
      (l) => `${l.from_page_id}>${l.to_page_id}`,
    ),
  );
  const navTargets = new Set(
    (db.prepare('SELECT DISTINCT to_page_id FROM links WHERE website_id = ? AND in_nav = 1 AND to_page_id IS NOT NULL').all(ctx.site.id) as { to_page_id: number }[]).map((r) => r.to_page_id),
  );
  const t = (p: PageRow) => displayTitle(p, ctx.brand);
  const eligible = ctx.okPages.filter((p) => p.page_type !== 'utility' && !p.noindex);
  const selectedIds = new Set(selected.map((p) => p.id));

  // Orphan pages (site-wide)
  for (const p of eligible.filter((p) => p.page_type !== 'homepage' && p.inbound_internal === 0).slice(0, 40)) {
    const sources = similarPages(ctx, p, 3);
    recs.push({
      type: 'orphan_page',
      pageId: p.id,
      targetPageId: sources[0]?.page.id ?? null,
      title: `Orphan page: ${t(p)}`,
      detail: `${p.url} has no internal links pointing to it${p.in_sitemap ? ' (it is only discoverable through the sitemap)' : ''}. Visitors cannot reach it by browsing.`,
      suggestion: sources.length
        ? `Link to it from: ${sources.map((s) => `"${t(s.page)}" (${s.page.url})`).join('; ')} using anchor text like "${pageKeywords(ctx, p, 1)[0] ?? t(p)}".`
        : 'Link to it from a relevant category/hub page or the navigation.',
      priority: selectedIds.has(p.id) ? 'high' : 'medium',
    });
  }

  // Selected pages: inbound + cross-page recommendations
  for (const p of selected) {
    if (p.status_code !== 200) continue;
    const anchor = pageKeywords(ctx, p, 1)[0] ?? t(p);
    const sims = similarPages(ctx, p, 8).filter((s) => !linkPairs.has(`${s.page.id}>${p.id}`));
    if (p.page_type !== 'homepage' && p.inbound_internal < 3) {
      recs.push({
        type: 'weak_inbound',
        pageId: p.id,
        targetPageId: null,
        title: `Few internal links to campaign page: ${t(p)}`,
        detail: `Only ${p.inbound_internal} page(s) link to this campaign page. Internal links help visitors (and search engines) discover it.`,
        suggestion: sims.length ? `Add contextual links from the ${Math.min(3, sims.length)} most related pages listed as cross-link recommendations.` : 'Add a link from the homepage or a hub page.',
        priority: 'high',
      });
    }
    for (const s of sims.slice(0, 4)) {
      recs.push({
        type: 'cross_link',
        pageId: s.page.id,
        targetPageId: p.id,
        title: `Link "${t(s.page)}" → "${t(p)}"`,
        detail: `These pages are topically related (similarity ${(s.score * 100).toFixed(0)}%) but ${s.page.url} does not link to ${p.url}.`,
        suggestion: `In a relevant paragraph of "${t(s.page)}", add a link with anchor text "${anchor}" pointing to ${p.url}.`,
        priority: s.score > 0.3 ? 'high' : 'medium',
      });
    }
    if (p.internal_links_out < 3) {
      const outs = similarPages(ctx, p, 3).filter((s) => !linkPairs.has(`${p.id}>${s.page.id}`));
      recs.push({
        type: 'few_outbound',
        pageId: p.id,
        targetPageId: outs[0]?.page.id ?? null,
        title: `Campaign page is a dead end: ${t(p)}`,
        detail: `${p.url} links to only ${p.internal_links_out} other internal page(s); visitors arriving from campaigns have nowhere to go next.`,
        suggestion: outs.length ? `Add next-step links to: ${outs.map((o) => `"${t(o.page)}"`).join(', ')}.` : 'Add links to related content or a clear call to action.',
        priority: 'high',
      });
    }
  }

  // Missing related-content sections (articles/products that link to no sibling of the same type)
  const byType = (type: string) => eligible.filter((p) => p.page_type === type);
  for (const type of ['blog', 'product'] as const) {
    const siblings = byType(type);
    if (siblings.length < 3) continue;
    const ids = new Set(siblings.map((s) => s.id));
    const lacking = siblings.filter((p) => ![...ids].some((id) => id !== p.id && linkPairs.has(`${p.id}>${id}`)));
    if (lacking.length) {
      const example = lacking.find((p) => selectedIds.has(p.id)) ?? lacking[0];
      const sims = similarPages(ctx, example, 3).filter((s) => s.page.page_type === type);
      recs.push({
        type: 'related_content',
        pageId: example.id,
        targetPageId: null,
        title: `${lacking.length} ${type === 'blog' ? 'article' : 'product'} page(s) have no "${type === 'blog' ? 'Related articles' : 'You may also like'}" section`,
        detail: `These pages do not link to any other ${type === 'blog' ? 'article' : 'product'}: ${lacking.slice(0, 5).map((p) => p.url).join(', ')}${lacking.length > 5 ? ' …' : ''}.`,
        suggestion: `Add a related-content block below the main content showing 3 similar ${type === 'blog' ? 'articles' : 'products'}${sims.length ? ` (e.g. for "${t(example)}": ${sims.map((s) => `"${t(s.page)}"`).join(', ')})` : ''}. Most CMSs support this via a template change.`,
        priority: 'medium',
      });
    }
  }

  // Navigation opportunities
  const navCandidates = eligible
    .filter((p) => (p.page_type === 'landing' || p.page_type === 'category') && !navTargets.has(p.id) && p.promotion_score >= 55)
    .sort((a, b) => b.promotion_score - a.promotion_score)
    .slice(0, 5);
  for (const p of navCandidates) {
    recs.push({
      type: 'navigation',
      pageId: p.id,
      targetPageId: null,
      title: `Consider adding "${t(p)}" to navigation`,
      detail: `${p.url} is a ${p.page_type} page with a promotion score of ${p.promotion_score}, but it is not linked from the header or navigation menu.`,
      suggestion: 'Add it to the main menu, a mega-menu column, or the footer so visitors can find it from every page.',
      priority: selectedIds.has(p.id) ? 'high' : 'low',
    });
  }

  // Content clusters (greedy grouping by similarity)
  const pool = eligible.filter((p) => p.page_type !== 'homepage');
  const used = new Set<number>();
  let clusters = 0;
  for (const seed of [...pool].sort((a, b) => b.inbound_internal - a.inbound_internal)) {
    if (used.has(seed.id) || clusters >= 8) continue;
    const members = similarPages(ctx, seed, 10, 0.2).filter((s) => !used.has(s.page.id) && s.page.page_type !== 'homepage');
    if (members.length < 2) continue;
    used.add(seed.id);
    members.forEach((m) => used.add(m.page.id));
    clusters++;
    const all = [seed, ...members.map((m) => m.page)];
    const pillar = all.sort((a, b) => (b.page_type === 'category' ? 1 : 0) - (a.page_type === 'category' ? 1 : 0) || b.word_count - a.word_count)[0];
    const topic = pageKeywords(ctx, seed, 1)[0] ?? t(seed);
    const missing = all.filter((m) => m.id !== pillar.id && (!linkPairs.has(`${m.id}>${pillar.id}`) || !linkPairs.has(`${pillar.id}>${m.id}`)));
    recs.push({
      type: 'content_cluster',
      pageId: pillar.id,
      targetPageId: null,
      title: `Topic cluster "${topic}" (${all.length} pages)`,
      detail: `Related pages: ${all.map((m) => `"${t(m)}"`).join(', ')}. Suggested pillar page: "${t(pillar)}" (${pillar.url}).`,
      suggestion: missing.length
        ? `Link every cluster page to the pillar and the pillar to every cluster page. ${missing.length} page(s) are missing a link in one direction.`
        : 'The cluster is already well interlinked — keep new articles on this topic linked to the pillar.',
      priority: missing.length && all.some((m) => selectedIds.has(m.id)) ? 'high' : missing.length ? 'medium' : 'low',
    });
  }

  // Broken internal links
  const broken = db
    .prepare(
      `SELECT l.from_page_id, l.to_url, l.status_code, l.check_error, l.anchor, p.url from_url FROM links l JOIN pages p ON p.id = l.from_page_id
       WHERE l.website_id = ? AND l.is_internal = 1 AND (l.status_code >= 400 OR l.check_error IS NOT NULL) LIMIT 30`,
    )
    .all(ctx.site.id) as { from_page_id: number; to_url: string; status_code: number | null; check_error: string | null; anchor: string; from_url: string }[];
  for (const b of broken) {
    recs.push({
      type: 'broken_link',
      pageId: b.from_page_id,
      targetPageId: null,
      title: `Broken internal link on ${b.from_url}`,
      detail: `Link "${b.anchor || b.to_url}" → ${b.to_url} returns ${b.status_code ?? b.check_error}.`,
      suggestion: 'Update the link to the correct URL, or add a 301 redirect from the old URL.',
      priority: 'high',
    });
  }
  const order = { high: 0, medium: 1, low: 2 };
  return recs.sort((a, b) => order[a.priority] - order[b.priority]);
}
