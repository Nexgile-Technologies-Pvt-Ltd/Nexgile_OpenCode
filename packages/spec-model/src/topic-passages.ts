/**
 * Where a project's documents speak of a topic (SCP-12): the passages with the topic's words, which the server hands to
 * the agent, and the place of the words that the agent then names as its proof.
 *
 * A passage is one criterion, rule, list item, table row or paragraph, with its place as the sources of a requirement
 * name one (`sourceAnchorsOf`): the criterion or the rule it is, else the heading above it. Code is left out: a word in
 * a program is no decision about the product. Pure and browser-safe.
 */
import { headingOf, specLines, type SpecLine } from './grammar/spec/lines.ts';
import { quoteIndex } from './quote-find.ts';
import { sourceAnchorsOf, type SourceAnchor } from './source-anchors.ts';
import type { ProjectTopic } from './topic-catalogue.ts';
import { replaceBetween } from './text-ends.ts';

export interface TopicBlock {
  /** Null above the first heading. */
  anchor: string | null;
  headingPath: string[];
  text: string;
  /** It is a heading itself, which says less than what stands under it. */
  isTitle: boolean;
}

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const ROW = /^\s*\|/;
/** The line under a table's head. */
const RULE = /^[\s|:-]+$/;

/** The front matter's lines, which say nothing about the product. */
function frontMatterEnd(lines: readonly SpecLine[]): number {
  if (lines[0]?.text.trim() !== '---') return 0;
  const end = lines.findIndex((l, i) => i > 0 && l.text.trim() === '---');
  return end === -1 ? 0 : end + 1;
}

/** A passage all in italics: the line that says what belongs into an empty section. */
const GUIDANCE = /^(?:_[^_]+_|\*[^*]+\*)$/;

/** The passages of a document of this kind, in the order of its text. The guidance of a section nobody filled is none. */
export function topicBlocks(markdown: string, kind: string): TopicBlock[] {
  const lines = specLines(markdown);
  const anchors = sourceAnchorsOf(markdown, kind);
  const headings = new Map(anchors.filter((a) => a.kind === 'heading').map((a) => [a.line, a]));
  // a requirement is the heading above its criteria; a rule of a feature is a line of its own
  const own = new Map<number, SourceAnchor>();
  for (const a of anchors) if (a.kind !== 'heading') own.set(a.line, a);
  const out: TopicBlock[] = [];
  const path: Array<{ level: number; text: string }> = [];
  let above: string | null = null;
  let open: { anchor: string | null; lines: string[] } | null = null;
  const close = () => {
    const text = open?.lines.join('\n').trim();
    if (open && text && !GUIDANCE.test(text)) out.push({ anchor: open.anchor, headingPath: path.map((h) => h.text), text, isTitle: false });
    open = null;
  };
  for (const line of lines.slice(frontMatterEnd(lines))) {
    if (line.fenced || line.text.trim() === '') {
      close();
      continue;
    }
    const heading = headingOf(line);
    if (heading) {
      close();
      while (path.length > 0 && path[path.length - 1]!.level >= heading.level) path.pop();
      path.push({ level: heading.level, text: heading.text });
      above = own.get(line.number)?.id ?? headings.get(line.number)?.id ?? above;
      if (heading.text) out.push({ anchor: above, headingPath: path.map((h) => h.text), text: heading.text, isTitle: true });
      continue;
    }
    if (ROW.test(line.text) && RULE.test(line.text)) continue;
    const place = own.get(line.number)?.id;
    if (place !== undefined || ITEM.test(line.text) || ROW.test(line.text)) close();
    open ??= { anchor: place ?? above, lines: [] };
    open.lines.push(line.text);
  }
  close();
  return out;
}

interface Word {
  /** The place of its topic in the list. */
  topic: number;
  text: string;
  /** It may stand inside another word: German puts words together. */
  inside: boolean;
  /** The passage it was counted in last. */
  countedIn: number;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const folded = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
/** Whether a text has one of these words, read as the passages are: small letters, one blank between two words. */
export const saysOneOf = (text: string, words: readonly string[]): boolean => {
  const read = folded(text);
  return words.some((w) => read.includes(w));
};
const keyAt = (text: string, at: number) => text.charCodeAt(at) * 65_536 + text.charCodeAt(at + 1);

/**
 * How many different words of each topic a text has, for many texts: each is read once, and the words are looked up by
 * their first two characters. A large project has thousands of passages, and this runs in the server.
 */
function wordCounter(topics: ReadonlyArray<Pick<ProjectTopic, 'words'>>): (text: string) => Map<number, number> {
  const byStart = new Map<number, Word[]>();
  const single = new Map<number, Word[]>();
  for (const [topic, { words }] of topics.entries()) {
    const seen = new Set<string>();
    for (const [language, list] of Object.entries(words)) {
      for (const word of list) {
        const text = folded(word).trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        const entry = { topic, text, inside: (language === 'de' && text.length >= 5) || !LETTER_OR_DIGIT.test(text[0]!), countedIn: -1 };
        const map = text.length === 1 ? single : byStart;
        const key = text.length === 1 ? text.charCodeAt(0) : keyAt(text, 0);
        map.set(key, [...(map.get(key) ?? []), entry]);
      }
    }
  }
  let reading = 0;
  return (source) => {
    const text = folded(source);
    const counts = new Map<number, number>();
    reading += 1;
    for (let at = 0; at < text.length; at++) {
      const words = byStart.get(keyAt(text, at));
      const more = single.size > 0 ? single.get(text.charCodeAt(at)) : undefined;
      if (!words && !more) continue;
      for (const w of [...(words ?? []), ...(more ?? [])]) {
        if (w.countedIn === reading || !text.startsWith(w.text, at)) continue;
        if (!w.inside && at > 0 && LETTER_OR_DIGIT.test(text[at - 1]!)) continue;
        w.countedIn = reading;
        counts.set(w.topic, (counts.get(w.topic) ?? 0) + 1);
      }
    }
    return counts;
  };
}

export interface TopicDocument {
  id: string;
  kind: string;
  markdown: string;
}

export interface TopicPassage {
  documentId: string;
  anchor: string | null;
  headingPath: string[];
  text: string;
}

export const TOPIC_PASSAGES_MAX = 3;
export const TOPIC_PASSAGE_CHARS = 300;

const cut = (text: string, max: number) => {
  const signs = Array.from(text.replace(/\s+/g, ' ').trim());
  return signs.length <= max ? signs.join('') : `${signs.slice(0, max).join('')}…`;
};

/**
 * The passages of the documents that have a word of each topic, by the topic's id: those with the most different words
 * first, then a criterion or a rule before other text and a heading last, then in the order of the documents. At most
 * `max` for a topic, and no document has them all while another one says nearly as much about it.
 */
export function topicPassages(topics: ReadonlyArray<Pick<ProjectTopic, 'id' | 'words'>>, documents: readonly TopicDocument[], max = TOPIC_PASSAGES_MAX): Map<string, TopicPassage[]> {
  const count = wordCounter(topics);
  const hitsOf = topics.map((): Array<{ block: TopicBlock & { documentId: string }; at: number; count: number }> => []);
  let at = 0;
  for (const d of documents) {
    for (const b of topicBlocks(d.markdown, d.kind)) {
      const block = { ...b, documentId: d.id };
      for (const [topic, n] of count(b.text)) hitsOf[topic]!.push({ block, at, count: n });
      at += 1;
    }
  }
  return new Map(
    topics.map((topic, i) => {
      const hits = hitsOf[i]!.sort((a, b) => b.count - a.count || rank(a.block) - rank(b.block) || a.at - b.at);
      const best = hits[0]?.count ?? 0;
      const seen = new Set<string>();
      const first = hits.filter((h) => h.count * 2 > best && !seen.has(h.block.documentId) && seen.add(h.block.documentId)).slice(0, max);
      const picked = [...first, ...hits.filter((h) => !first.includes(h)).slice(0, max - first.length)];
      return [topic.id, picked.map(({ block }) => ({ documentId: block.documentId, anchor: block.anchor, headingPath: block.headingPath, text: cut(block.text, TOPIC_PASSAGE_CHARS) }))];
    }),
  );
}

/** Whether a document says anything: a new one has headings and the lines that say what belongs under them. */
export function hasText(markdown: string): boolean {
  const body = replaceBetween(markdown.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, ''), [['<!--', '-->']], () => '');
  return body.split('\n').some((line) => {
    const text = line.trim();
    return text !== '' && !/^#{1,6}(?:\s|$)/.test(text) && !GUIDANCE.test(text);
  });
}

const rank = (block: TopicBlock) => (block.isTitle ? 2 : block.anchor === null || block.anchor.startsWith('#') ? 1 : 0);

export interface FoundTopicPlace {
  anchor: string | null;
  headingPath: string[];
  /** The words as the document writes them. */
  quote: string;
}

/** Finds words in a document, for several of them: null when they are not in it (any more), or too few to say what they prove. */
export function topicPlaces(markdown: string, kind: string): (quote: string) => FoundTopicPlace | null {
  const blocks = topicBlocks(markdown, kind);
  const index = quoteIndex(blocks);
  return (quote) => {
    const found = index.find(quote);
    if (typeof found === 'string') return null;
    return { anchor: blocks[found.passage]!.anchor, headingPath: found.headingPath, quote: found.exact };
  };
}
