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

/** The passages of a document of this kind, in the order of its text. */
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
    if (open && text) out.push({ anchor: open.anchor, headingPath: path.map((h) => h.text), text, isTitle: false });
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

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]").replace(/\s+/g, '\\s+');

/** Whether a text has a word that begins so. German puts words together, so a long one may stand inside another. */
function matcher(words: ProjectTopic['words']): Array<(text: string) => boolean> {
  const seen = new Set<string>();
  return Object.entries(words).flatMap(([language, list]) =>
    list.flatMap((word) => {
      const plain = word.trim().toLowerCase();
      if (!plain || seen.has(plain)) return [];
      seen.add(plain);
      const inside = language === 'de' && plain.length >= 5;
      const starts = !inside && /^[\p{L}\p{N}]/u.test(plain) ? '(?<![\\p{L}\\p{N}])' : '';
      const pattern = new RegExp(`${starts}${escaped(plain)}`, 'iu');
      return [(text: string) => pattern.test(text)];
    }),
  );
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
 * first, then a criterion or a rule before other text and a heading last, then in the order of the documents. At most `max` for a topic,
 * and no document has them all while another one speaks of the topic too.
 */
export function topicPassages(topics: ReadonlyArray<Pick<ProjectTopic, 'id' | 'words'>>, documents: readonly TopicDocument[], max = TOPIC_PASSAGES_MAX): Map<string, TopicPassage[]> {
  const blocks = documents.flatMap((d) => topicBlocks(d.markdown, d.kind).map((b) => ({ ...b, documentId: d.id })));
  return new Map(
    topics.map((topic) => {
      const words = matcher(topic.words);
      const hits = blocks
        .map((block, at) => ({ block, at, count: words.filter((has) => has(block.text)).length }))
        .filter((h) => h.count > 0)
        .sort((a, b) => b.count - a.count || rank(a.block) - rank(b.block) || a.at - b.at);
      const first = hits.filter((h, i) => hits.findIndex((o) => o.block.documentId === h.block.documentId) === i);
      const picked = [...first.slice(0, max), ...hits.filter((h) => !first.includes(h))].slice(0, max);
      return [topic.id, picked.map(({ block }) => ({ documentId: block.documentId, anchor: block.anchor, headingPath: block.headingPath, text: cut(block.text, TOPIC_PASSAGE_CHARS) }))];
    }),
  );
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
