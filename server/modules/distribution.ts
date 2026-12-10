import type { PageRow } from '../analysis/siteAudit.js';
import { firstSentences, hashtag, titleCase, truncate } from '../analysis/text.js';
import { displayTitle, headingsOf, pageKeywords, type SiteContext } from './context.js';
import { detectIntent } from './seo.js';

export interface AssetDraft {
  module: 'distribution' | 'social';
  channel: string;
  kind: string;
  title: string;
  body: string;
  creativeDirection: string | null;
  charLimit: number | null;
}

export interface DistributionInput {
  ctx: SiteContext;
  page: PageRow;
  audience: string | null;
  country: string | null;
  link: (channel: string) => string;
}

function keyPoints(page: PageRow, keywords: string[]): string[] {
  const hs = headingsOf(page, [2, 3])
    .filter((h) => !/(related|share|comments?|subscribe|newsletter|menu|footer|follow us|recent posts|categories)/i.test(h))
    .slice(0, 5);
  if (hs.length >= 3) return hs;
  const sentences = ((page.body_text ?? '').match(/[^.!?]+[.!?]+/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 7 && s.length < 180);
  const picked = sentences.filter((s) => keywords.some((k) => s.toLowerCase().includes(k))).slice(0, 4 - hs.length);
  return [...hs, ...picked].slice(0, 5);
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : truncate(s, max);
}

export function generateDistributionAssets(input: DistributionInput): AssetDraft[] {
  const { ctx, page } = input;
  const brand = ctx.brand;
  const title = displayTitle(page, brand);
  const keywords = pageKeywords(ctx, page, 8);
  const primary = keywords[0] ?? title.toLowerCase();
  const intent = detectIntent(page, `${page.title} ${page.h1} ${page.body_text?.slice(0, 3000)}`).type;
  const summary = firstSentences(page.meta_description || page.body_text || title, 220);
  const longSummary = firstSentences(page.body_text || page.meta_description || title, 600);
  const points = keyPoints(page, keywords);
  const audience = input.audience?.trim() || 'people interested in ' + primary;
  const tags = [...new Set(keywords.slice(0, 4).map(hashtag))].filter((t) => t.length > 2 && t.length < 30);
  const bullet = (arr: string[], sym = '•') => arr.map((p) => `${sym} ${clip(p.replace(/[.:]$/, ''), 110)}`).join('\n');
  const typeNoun = page.page_type === 'product' ? 'product' : page.page_type === 'blog' ? 'article' : page.page_type === 'category' ? 'collection' : 'page';
  const cta = intent === 'transactional' ? 'Take a look' : intent === 'commercial' ? 'Compare the options' : 'Read it here';
  const L = input.link;

  const out: AssetDraft[] = [];

  // ---------- Social Distribution Workspace ----------
  out.push({
    module: 'social',
    channel: 'linkedin',
    kind: 'post',
    title: `LinkedIn post — ${title}`,
    body: clip(
      `${titleCase(primary)}: what ${audience} should know.\n\n${summary}\n\n${points.length ? `Inside:\n${bullet(points, '→')}\n\n` : ''}${cta}: ${L('linkedin')}\n\n${tags.slice(0, 3).join(' ')}`,
      3000,
    ),
    creativeDirection: `1200×627 link preview or a document carousel (4–6 slides) turning the key points into one idea per slide. Brand colours, large readable type, ${brand} logo on the last slide.`,
    charLimit: 3000,
  });
  out.push({
    module: 'social',
    channel: 'facebook',
    kind: 'post',
    title: `Facebook post — ${title}`,
    body: clip(`${summary}\n\n${points.slice(0, 3).length ? bullet(points.slice(0, 3), '✅') + '\n\n' : ''}👉 ${cta}: ${L('facebook')}`, 2000),
    creativeDirection: 'Use the page’s Open Graph image (1200×630). Ask a question in the first comment to start a genuine conversation — reply to every comment.',
    charLimit: 2000,
  });
  out.push({
    module: 'social',
    channel: 'instagram',
    kind: 'carousel caption',
    title: `Instagram caption — ${title}`,
    body: clip(`${titleCase(title)} ✨\n\n${clip(summary, 300)}\n\n${points.length ? `Swipe for:\n${bullet(points.slice(0, 4), '▪️')}\n\n` : ''}Full ${typeNoun} via the link in our bio 🔗\n\n${[...tags, hashtag(brand)].slice(0, 8).join(' ')}`, 2200),
    creativeDirection: `1080×1350 carousel: slide 1 = hook "${clip(titleCase(primary), 40)}", slides 2–5 = one key point each, final slide = "Link in bio". Put the tracking link in your bio or a Story link sticker: ${L('instagram')}`,
    charLimit: 2200,
  });
  out.push({
    module: 'social',
    channel: 'reddit',
    kind: 'value-first post draft',
    title: clip(`${titleCase(primary)} — ${intent === 'informational' ? 'what I learned / notes for anyone researching this' : 'looking for feedback'}`, 300),
    body: `${longSummary}\n\n${points.length ? `Key points:\n${bullet(points, '-')}\n\n` : ''}Disclosure: I’m with ${brand}. If links are allowed in this community, the full ${typeNoun} is here: ${L('reddit')}\n\nHappy to answer questions in the comments.`,
    creativeDirection: 'Read and follow each subreddit’s rules before posting; many forbid self-promotion. Lead with useful text, disclose affiliation, post from your genuine account and participate in the discussion. Never use multiple accounts or vote manipulation.',
    charLimit: 40000,
  });
  out.push({
    module: 'social',
    channel: 'pinterest',
    kind: 'pin',
    title: clip(titleCase(title), 100),
    body: clip(`${summary} ${tags.slice(0, 3).join(' ')}`, 500),
    creativeDirection: `Vertical 1000×1500 pin with a bold text overlay "${clip(titleCase(primary), 45)}". Set the pin destination link to ${L('pinterest')} and add it to a relevant board.`,
    charLimit: 500,
  });
  out.push({
    module: 'social',
    channel: 'x',
    kind: 'post',
    title: `X post — ${title}`,
    body: (() => {
      const link = L('x');
      const room = 280 - 24 - 2; // links count as 23 chars on X
      const tagStr = tags.slice(0, 2).join(' ');
      const text = clip(`${titleCase(primary)}: ${clip(summary, 160)}`, room - tagStr.length - 1);
      return `${text} ${tagStr}\n${link}`;
    })(),
    creativeDirection: 'Attach the OG image or a short native video clip. For a thread, post each key point as a reply and put the link in the final post.',
    charLimit: 280,
  });
  out.push({
    module: 'social',
    channel: 'x',
    kind: 'thread',
    title: `X thread — ${title}`,
    body: [
      `1/ ${clip(`${titleCase(primary)}: ${summary}`, 270)}`,
      ...points.slice(0, 4).map((p, i) => `${i + 2}/ ${clip(p, 270)}`),
      `${Math.min(points.length, 4) + 2}/ Full ${typeNoun}: ${L('x')}`,
    ].join('\n\n'),
    creativeDirection: 'Post as a thread; each numbered paragraph is one post.',
    charLimit: 280,
  });
  out.push({
    module: 'social',
    channel: 'community',
    kind: 'community post',
    title: `Online community post — ${title}`,
    body: `Hi all — sharing a resource that may help ${audience}.\n\n${summary}\n\n${points.length ? bullet(points.slice(0, 4), '-') + '\n\n' : ''}Link: ${L('community')}\n\n(I’m part of the ${brand} team — feedback very welcome.)`,
    creativeDirection: 'For Slack/Discord/Facebook Groups/LinkedIn Groups: only post in communities where sharing resources is allowed (check pinned rules), and adapt the wording to the conversation already happening.',
    charLimit: null,
  });

  // ---------- Content Distribution module ----------
  out.push({
    module: 'distribution',
    channel: 'short_video',
    kind: 'short-form video script',
    title: `Short-form video script (Reels / Shorts / TikTok) — ${title}`,
    body: [
      `HOOK (0–3s): "${intent === 'informational' ? `Most people get ${primary} wrong.` : `Looking for ${primary}? Watch this first.`}"`,
      ...points.slice(0, 3).map((p, i) => `BEAT ${i + 1} (${3 + i * 8}–${11 + i * 8}s): ${clip(p, 140)}`),
      `CTA (last 3s): "Full ${typeNoun} at ${new URL(page.url).hostname} — link in bio."`,
      `\nCaption: ${clip(summary, 150)} ${tags.slice(0, 4).join(' ')}`,
      `Link for bio / link sticker: ${L('short_video')}`,
    ].join('\n'),
    creativeDirection: '9:16 vertical, 20–35 seconds, on-screen captions, face-to-camera or screen recording. Show the actual product/page — no misleading thumbnails.',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'community',
    kind: 'community discussion draft',
    title: `Discussion starter — ${titleCase(primary)}`,
    body: `What’s your approach to ${primary}?\n\nWe’ve been looking into this and found that ${clip(summary.charAt(0).toLowerCase() + summary.slice(1), 260)}\n\nCurious how others handle it:\n- What has worked for you?\n- What would you do differently?\n\n(We wrote up our notes here if useful: ${L('community')} — but mainly interested in your experiences.)`,
    creativeDirection: 'Open a genuine discussion; the link is optional. Remove it if the community does not allow links.',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'forum',
    kind: 'forum participation suggestions',
    title: `Forum participation plan — ${titleCase(primary)}`,
    body: [
      `1. Search the forum for existing threads about "${primary}"${keywords[1] ? `, "${keywords[1]}"` : ''}${keywords[2] ? ` and "${keywords[2]}"` : ''}.`,
      `2. Reply only where you can add real value; answer the question fully in your reply (2–4 paragraphs).`,
      `3. Mention ${brand} only when directly relevant, and disclose your affiliation.`,
      `4. Include the link (${L('forum')}) only if the forum permits links and it genuinely helps the reader.`,
      `5. Add a signature link only where the forum allows signatures.`,
      `6. Track replies weekly and follow up on questions.`,
      `\nSuggested reply opener: "Good question — ${clip(summary, 200)}"`,
    ].join('\n'),
    creativeDirection: null,
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'newsletter',
    kind: 'newsletter snippet',
    title: `Newsletter snippet — ${title}`,
    body: `**${titleCase(title)}**\n\n${clip(summary, 280)}\n\n${points.length ? bullet(points.slice(0, 3)) + '\n\n' : ''}[${cta} →](${L('newsletter')})`,
    creativeDirection: 'Use in your own newsletter (to subscribers who opted in) or offer it to partner newsletters. Subject line idea: "' + clip(titleCase(primary), 50) + ' — quick read"',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'article',
    kind: 'article summary',
    title: `Article summary — ${title}`,
    body: `${titleCase(title)}\n\n${longSummary}\n\n${points.length ? `Key takeaways:\n${bullet(points)}\n\n` : ''}Source: ${brand} — ${L('article')}`,
    creativeDirection: 'Use for Medium/LinkedIn Articles/Substack republishing as a summary with a link back, or set a canonical URL pointing to the original page if republishing in full.',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'qa',
    kind: 'educational answer (Q&A sites)',
    title: `Q&A answer — "What should I know about ${primary}?"`,
    body: `Short answer: ${clip(summary, 240)}\n\nA bit more detail:\n${points.length ? bullet(points.slice(0, 4), '-') : `- ${clip(longSummary, 300)}`}\n\nIn practice, the right choice depends on your situation${input.audience ? ` as ${input.audience}` : ''}. I’m with ${brand} and we put together a longer explanation here: ${L('qa')}`,
    creativeDirection: 'Answer existing questions on Quora / Stack Exchange-type sites only where relevant. Each answer must be complete on its own; disclose affiliation; follow each site’s self-promotion rules.',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'community',
    kind: 'discussion contribution',
    title: `Reply template for existing discussions — ${titleCase(primary)}`,
    body: `+1 to what others said. One thing that often gets missed with ${primary}: ${points[0] ? clip(points[0].toLowerCase(), 180) : clip(summary, 180)}.\n\n${points[1] ? `Also worth checking: ${clip(points[1].toLowerCase(), 160)}.\n\n` : ''}(Disclosure: I work with ${brand}; we cover this in more depth at ${L('community')} if it’s useful.)`,
    creativeDirection: 'Adapt to the specific thread. Only contribute where the topic genuinely matches.',
    charLimit: null,
  });
  out.push({
    module: 'distribution',
    channel: 'share',
    kind: 'shareable descriptions',
    title: `Shareable descriptions — ${title}`,
    body: [
      `Short (≤140): ${clip(`${titleCase(primary)} — ${summary}`, 140)}`,
      `Medium (≤300): ${clip(`${titleCase(title)}. ${summary}`, 300)}`,
      `One-liner for messaging apps: ${clip(`Thought you’d find this useful: ${title}`, 120)} ${L('share')}`,
      `Link: ${L('share')}`,
    ].join('\n\n'),
    creativeDirection: 'For direct messages to people who would genuinely want it, bios, profile links and partner pages.',
    charLimit: null,
  });
  return out;
}
