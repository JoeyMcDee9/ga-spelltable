import glossary from './keywords.json';

export interface Keyword {
  term: string;
  text: string;
  /** A summary written for this app, not official reminder text. */
  verify?: boolean;
}

interface Entry extends Keyword {
  match?: string;
  caseSensitive?: boolean;
}

export type Token = { kind: 'text'; text: string } | { kind: 'keyword'; text: string; keyword: Keyword };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build a tokenizer that splits rules text into plain runs and keyword mentions. At any
 * position the longest match wins ("Link Shield" over "Link", "Level Locked 2" over "Level 2+").
 */
export function createTokenizer(entries: Entry[]) {
  const rules = entries.map((e) => ({
    kw: { term: e.term, text: e.text, ...(e.verify ? { verify: true } : {}) } as Keyword,
    re: new RegExp(`(?<![\\w-])(?:${e.match ?? escape(e.term)})(?![\\w-])`, e.caseSensitive ? 'g' : 'gi'),
  }));
  return (text: string): Token[] => {
    // Every match of every rule, then a left-to-right sweep keeping the longest at each start.
    const hits: { start: number; end: number; kw: Keyword }[] = [];
    for (const r of rules) {
      r.re.lastIndex = 0;
      for (const m of text.matchAll(r.re)) hits.push({ start: m.index!, end: m.index! + m[0].length, kw: r.kw });
    }
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const out: Token[] = [];
    let pos = 0;
    for (const h of hits) {
      if (h.start < pos) continue;
      if (h.start > pos) out.push({ kind: 'text', text: text.slice(pos, h.start) });
      out.push({ kind: 'keyword', text: text.slice(h.start, h.end), keyword: h.kw });
      pos = h.end;
    }
    if (pos < text.length) out.push({ kind: 'text', text: text.slice(pos) });
    return out;
  };
}

export const tokenize = createTokenizer((glossary as { keywords: Entry[] }).keywords);
