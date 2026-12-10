/** Local, dependency-free text analysis helpers (tokenisation, n-grams, TF-IDF, similarity). */

export const STOPWORDS = new Set(
  `a about above after again against all also am an and any are aren't as at be because been before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further get gets got had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself just let's like make me more most mustn't my myself new no nor not now of off on once one only or other ought our ours ourselves out over own per same shan't she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves then there there's these they they'd they'll they're they've this those through to too under until up us use used using very via was wasn't we we'd we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's will with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves
  home page click read learn see view menu login log sign cookie cookies privacy policy terms copyright rights reserved contact skip content main navigation toggle search close open next previous back top site website www com http https html php amp nbsp
  get best great good way ways really just much many well even still one two three first last may might must shall will yes`
    .split(/\s+/)
    .filter(Boolean),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
    .map((t) => t.replace(/['’]s$/, '').replace(/^-+|-+$/g, ''))
    .filter((t) => t.length > 1 && t.length < 40);
}

export function contentTokens(text: string): string[] {
  return tokenize(text).filter((t) => !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

/** Count unigrams, bigrams and trigrams within punctuation-delimited segments; phrases may not start/end with a stopword. */
export function ngramCounts(text: string, weights = 1, into = new Map<string, number>()): Map<string, number> {
  for (const segment of text.split(/[.,;:!?|()\[\]{}"“”«»–—\/\\•·…\n]+|\s-\s/)) {
    const toks = tokenize(segment);
    for (let i = 0; i < toks.length; i++) {
      for (let n = 1; n <= 3 && i + n <= toks.length; n++) {
        const gram = toks.slice(i, i + n);
        if (STOPWORDS.has(gram[0]) || STOPWORDS.has(gram[gram.length - 1])) continue;
        if (gram.some((g) => /^\d+$/.test(g))) continue;
        const key = gram.join(' ');
        const inner = n === 3 && STOPWORDS.has(gram[1]) ? 0.6 : 1;
        into.set(key, (into.get(key) ?? 0) + weights * inner * (n === 1 ? 1 : n === 2 ? 1.6 : 1.9));
      }
    }
  }
  return into;
}

export interface DocLike {
  id: number;
  title: string;
  h1: string;
  headings: string[];
  metaDescription: string;
  bodyText: string;
}

export function docTerms(d: DocLike): Map<string, number> {
  const m = new Map<string, number>();
  ngramCounts(d.title, 4, m);
  ngramCounts(d.h1, 4, m);
  ngramCounts(d.headings.join(' . '), 2, m);
  ngramCounts(d.metaDescription, 2, m);
  ngramCounts(d.bodyText.slice(0, 15000), 1, m);
  return m;
}

export class Corpus {
  private df = new Map<string, number>();
  readonly size: number;
  readonly terms = new Map<number, Map<string, number>>();
  private head = new Map<number, string>();

  constructor(docs: DocLike[]) {
    this.size = Math.max(1, docs.length);
    for (const d of docs) {
      const t = docTerms(d);
      this.terms.set(d.id, t);
      this.head.set(d.id, ` ${tokenize(`${d.title} . ${d.h1}`).join(' ')} `);
      for (const k of t.keys()) this.df.set(k, (this.df.get(k) ?? 0) + 1);
    }
  }

  idf(term: string): number {
    return Math.log((1 + this.size) / (1 + (this.df.get(term) ?? 0))) + 1;
  }

  docFreq(term: string): number {
    return this.df.get(term) ?? 0;
  }

  /** Ranked keyphrases for a document. Penalises sitewide boilerplate terms. */
  keywords(id: number, limit = 15): { term: string; score: number }[] {
    const t = this.terms.get(id);
    if (!t) return [];
    const scored = [...t.entries()]
      .filter(([k, c]) => c >= 1.5 || k.includes(' '))
      .map(([k, c]) => {
        const df = this.df.get(k) ?? 1;
        // Terms in the page's own title/H1 describe the page even when they appear sitewide.
        const inHead = (this.head.get(id) ?? '').includes(` ${k} `);
        const boilerplate = !inHead && this.size >= 5 && df / this.size > 0.8 ? 0.2 : 1;
        const headBoost = inHead ? (k.includes(' ') ? 2.5 : 1.6) : 1;
        return { term: k, score: Math.log(1 + c) * this.idf(k) * boilerplate * headBoost };
      })
      .sort((a, b) => b.score - a.score);
    // de-duplicate phrases contained in, or overlapping the edge of, better-scored phrases ("grind garam" vs "garam masala")
    const out: { term: string; score: number }[] = [];
    const overlaps = (a: string, b: string) => {
      const ta = a.split(' ');
      const tb = b.split(' ');
      if (ta.length < 2 && tb.length < 2) return false;
      return ta[ta.length - 1] === tb[0] || tb[tb.length - 1] === ta[0];
    };
    for (const s of scored) {
      if (out.some((o) => ` ${o.term} `.includes(` ${s.term} `) || ` ${s.term} `.includes(` ${o.term} `) || overlaps(o.term, s.term))) continue;
      out.push({ term: s.term, score: Math.round(s.score * 100) / 100 });
      if (out.length >= limit) break;
    }
    return out;
  }

  vector(id: number): Map<string, number> {
    const t = this.terms.get(id) ?? new Map();
    const v = new Map<string, number>();
    for (const [k, c] of t) if (!k.includes(' ')) v.set(k, Math.log(1 + c) * this.idf(k));
    return v;
  }

  similarity(a: number, b: number): number {
    return cosine(this.vector(a), this.vector(b));
  }
}

export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, v] of a) {
    na += v * v;
    const w = b.get(k);
    if (w) dot += v * w;
  }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function titleCase(s: string): string {
  const small = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);
  return s
    .split(/\s+/)
    .map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

export function firstSentences(text: string, maxChars: number): string {
  // Split on sentence punctuation followed by whitespace/end, so "£6.50" or "v1.2" stay intact.
  const sentences = text.match(/.+?(?:[.!?]+(?=\s|$)|$)/g) ?? [text];
  let out = '';
  for (const s of sentences) {
    const t = s.trim();
    if (t.split(/\s+/).length < 5) continue;
    // Skip shop/UI boilerplate that makes poor promotional copy.
    if (/(add to (cart|basket|bag)|buy now|checkout|[£$€₹]\s?\d)/i.test(t)) continue;
    if ((out + ' ' + t).length > maxChars) break;
    out = out ? `${out} ${t}` : t;
  }
  return out || truncate(text, maxChars);
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'campaign';
}

export function hashtag(term: string): string {
  return '#' + term.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('').replace(/[^\p{L}\p{N}]/gu, '');
}
