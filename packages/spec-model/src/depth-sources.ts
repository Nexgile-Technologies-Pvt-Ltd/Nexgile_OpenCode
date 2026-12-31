/**
 * What the sources of a page leave open, before anybody looks at the page (DPH-5, docs/specs/checks.md#is-it-complete).
 *
 * Several agents go through the sources line by line, each through a short part of them, and one lays them side by side by
 * what they are about. Each notes where two places differ and what nobody decided. Then one agent says for all pages at
 * once which requirement has to settle which note. The notes are the same for every page that rests on the same sources, so
 * they are made once.
 *
 * Pure and browser-safe.
 */
import { answerNow, cut, DATA, isAlike, isSameFinding, isTakenBack, keyOf, listOf, NO_FINDING, oneLine, placesOf, sourceLines, string, type Places, type QuotedWords, type ShownSource } from './depth-shown.ts';
import { ruleKey } from './feature-rules.ts';
import { escapeUntrustedData } from './untrusted.ts';

/** The words of a source that a reader goes through at once. More, and it passes over what stands in the middle. */
export const DEPTH_READ_CHARS = 900;
/** Readings of the sources of one page: a long handbook is read as far as this goes. */
export const DEPTH_READS_MAX = 40;
export const DEPTH_READ_LANGUAGE = 'depth-read';

export const DEPTH_NOTE_KINDS = ['sources_differ', 'open', 'twice'] as const;
export type DepthNoteKind = (typeof DEPTH_NOTE_KINDS)[number];

/** Something that a reader noticed in the sources alone, before it looks at a page. The same for every page that rests on them. */
export interface SourceNote {
  kind: DepthNoteKind;
  where: string;
  words: string;
  other: QuotedWords | null;
  why: string;
}

/** A part of a source, between two ends of lines. */
export interface SourcePart {
  key: string;
  text: string;
}

/** The sources in parts of about the same length, so that several agents can read them side by side. */
export function partsToRead(sources: readonly ShownSource[]): SourcePart[] {
  const out: SourcePart[] = [];
  for (const source of sources) {
    const text = source.text.trim();
    const count = Math.max(1, Math.round(text.length / DEPTH_READ_CHARS));
    let now = '';
    let left = count;
    let rest = text.length;
    for (const line of text.split('\n')) {
      now += `${now ? '\n' : ''}${line}`;
      if (left > 1 && now.length >= rest / left) {
        if (now.trim()) out.push({ key: source.key, text: now.trim() });
        rest -= now.length;
        left -= 1;
        now = '';
      }
    }
    if (now.trim()) out.push({ key: source.key, text: now.trim() });
  }
  return out.slice(0, DEPTH_READS_MAX);
}

/** The prompt of an agent that goes through a part of the sources line by line, before anybody looks at a page. */
export function buildDepthReadPrompt(input: { sources: readonly ShownSource[]; part: SourcePart; language: string }): string {
  const { sources, part, language } = input;
  return `${[
    '# Specs agent job: what do these sources leave open?',
    '',
    'You are the Specs agent of Nexgile. A team writes requirements from the sources at the end. You read the sources and name what does not fit together and what nobody decided. The team takes what is easy to take; you look for what they pass over in silence. Be strict and fair: name nothing that is not there.',
    '',
    '## Task',
    '',
    'Go through the part of a source that stands at the end, from its first line to its last, tables, labels of buttons, numbers on a sketch and small remarks too. Write one row for every statement, every value and every label, in the order in which they stand there. Hold each one beside every other place in all the sources that is about the same thing. Then ask whether somebody could build it from these words alone.',
    '',
    '- `clear`: it can be built so, and every other place about it says the same. Or it is no rule of the product. Such a row has only `is` and its first 3 to 5 `words`.',
    '- `sources_differ`: another place says something else about the same thing: another number, date, name, role, way, order, or word of a button. Also when a table has another value than the text, and when a button says that something happens which the text denies. `other` and `other_words` are the other place.',
    '- `twice`: another place of the same source says the same rule in other words, so that one of them can be changed and the other forgotten. `other` and `other_words` are the other place.',
    '- `open`: what is built depends on something that no source says, or that can be read in two ways. A word without a measure ("quickly", "large", "urgent"). A role that can be two people ("the manager": whose?). A number, a sign, a colour or a tab on a screen that no source explains. An amount in another currency than the limit. The one who steps in is away too. Something is refused, changed or given up, and nobody says who tells each of the people it concerns, inside and outside, such as a customer or a supplier.',
    '',
    'What is `clear`, although it may look otherwise:',
    '',
    ...NO_FINDING,
    '- What any team would build in the same way without asking.',
    '',
    'One row names one thing. A statement that leaves two things open, or that differs from two places, has two rows with the same `words`. `why` says in one or two short sentences what does not fit, or what has to be decided.',
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_READ_LANGUAGE}\` that holds one JSON object, and nothing after it:`,
    '```json',
    '{"rows":[{"words":"…","is":"clear"},{"words":"…","is":"sources_differ","other":"S3","other_words":"…","why":"…"},{"words":"…","is":"open","why":"…"}]}',
    '```',
    `\`why\` is in ${language}. \`words\` and \`other_words\` are 3 to 20 words in one piece, copied letter by letter from the source, in its own language.`,
    '',
    DATA,
    '',
    ...sourceLines(sources, 0),
    `## The part that you go through, of ${part.key}`,
    '',
    `<untrusted_part source="${part.key}">`,
    escapeUntrustedData(part.text),
    '</untrusted_part>',
    '',
    answerNow(DEPTH_READ_LANGUAGE),
  ].join('\n')}\n`;
}

/** The prompt of an agent that lays the sources side by side by what they are about, and not line by line. It finds the pairs that the other readers pass over. */
export function buildDepthComparePrompt(input: { sources: readonly ShownSource[]; language: string }): string {
  const { sources, language } = input;
  return `${[
    '# Specs agent job: do these sources say the same?',
    '',
    'You are the Specs agent of Nexgile. A team writes requirements from the sources at the end. You lay the sources side by side and say where they do not say the same about one thing.',
    '',
    '## Task',
    '',
    'Collect everything that the sources say about each limit, amount, number, date, time, role, order of steps, state and button: in the text, in every cell of a table, on a sketch, in a message and in a meeting. Write one row for each thing that has a value at two places or more, also at two places of one source, and compare the values with each other:',
    '',
    '- `clear`: they say the same.',
    '- `sources_differ`: they do not. Look at both the number and the role of a row of a table: each is a thing of its own. When a later decision replaced a value, that is a row too: `why` says which one holds.',
    '- `twice`: one source says the same rule at two places in other words.',
    '',
    'What is no row: something that was only proposed, or proposed and refused; the same number about another thing; a number that was true in the past and is told as history.',
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_READ_LANGUAGE}\` that holds one JSON object, and nothing after it:`,
    '```json',
    '{"rows":[{"thing":"…","is":"clear"},{"thing":"…","is":"sources_differ","where":"S1","words":"…","other":"S3","other_words":"…","why":"…"}]}',
    '```',
    `\`thing\` is 2 to 6 words. \`why\` is one or two short sentences in ${language}. \`words\` and \`other_words\` are 3 to 20 words in one piece, copied letter by letter from the source, in its own language.`,
    '',
    DATA,
    '',
    ...sourceLines(sources, 0),
    answerNow(DEPTH_READ_LANGUAGE),
  ].join('\n')}\n`;
}

/** What a reader noticed in one part of the sources, or in all of them (`part` is null). Null: the reply holds no answer. */
export function parseDepthRead(reply: string, input: { sources: readonly ShownSource[]; part: SourcePart | null }): SourceNote[] | null {
  const list = listOf(reply, DEPTH_READ_LANGUAGE, 'rows');
  if (!list) return null;
  const places = placesOf({ requirements: [], questions: [], sources: input.sources });
  const out: SourceNote[] = [];
  for (const row of list) {
    const note = readNote({ ...row, ...(input.part ? { where: input.part.key } : {}), kind: row.is }, places);
    if (note && !out.some((n) => isSameFinding(n, note))) out.push(note);
  }
  return out;
}

/** The notes of several readers, each thing once. */
export function notesTogether(all: Iterable<readonly SourceNote[]>): SourceNote[] {
  const out: SourceNote[] = [];
  for (const notes of all) for (const note of notes) if (!out.some((n) => isSameFinding(n, note))) out.push(note);
  return out;
}

export const DEPTH_PLACE_LANGUAGE = 'depth-place';

/** A page as somebody sees it who looks for the place of a note: only what its requirements are called. */
export interface PageToPlace {
  /** `P2` */
  key: string;
  title: string;
  /** `P2.R1` */
  requirements: ReadonlyArray<{ key: string; title: string }>;
  /** What it says that is not part of it. */
  leavesOut?: readonly string[];
}

/** The prompt of an agent that says which requirement has to settle each note, over all pages at once: a page alone leaves to the others what the others leave to it. `isPart`: the others are not there yet, so a note about them waits for them. */
export function buildDepthPlacePrompt(input: { notes: readonly SourceNote[]; pages: readonly PageToPlace[]; isPart: boolean }): string {
  const { notes, pages, isPart } = input;
  return `${[
    '# Specs agent job: where does each note belong?',
    '',
    'You are the Specs agent of Nexgile. Somebody read the sources of a product and noted what does not fit together and what nobody decided. Say for each note which requirement has to settle it.',
    '',
    DATA,
    '',
    '## The pages',
    '',
    '<untrusted_pages>',
    ...pages.flatMap((p) => [
      escapeUntrustedData(`${p.key} ${cut(oneLine(p.title), 200)}`),
      ...p.requirements.map((r) => escapeUntrustedData(`${r.key} ${cut(oneLine(r.title), 200)}`)),
      ...(p.leavesOut ?? []).map((text) => escapeUntrustedData(`${p.key} is not about: ${cut(oneLine(text), 200)}`)),
    ]),
    '</untrusted_pages>',
    '',
    '## The notes',
    '',
    ...notesShown(notes),
    '',
    '## Task',
    '',
    'Write one row for every note:',
    '',
    ...(isPart
      ? [
          '- These pages are only a part of the product: the other pages are written later, and the notes about them have their turn then.',
          '- `about` says in two to six words which part of the product the note is about, for example "approving large invoices", "the nightly export", "who may sign in".',
          '- `at` is the key of a requirement when this part is what the title of the requirement says. Otherwise `at` is `later`, also when a requirement comes near to it: a step before or after it, a list, an export or a rule for everybody that no title names. What a page is not about is `later` for that page.',
        ]
      : ['- `at` is the key of the requirement that it is about, or that comes nearest to it. A label, a number or a tab on a screen belongs to the requirement that shows this screen or this list.']),
    SAME_ROW,
    `- \`at\` is \`none\` only for a note that has nothing to do with the product.${isPart ? '' : ' Something that is left for later, or a word that nobody explains, has a requirement too: the one where somebody would stumble over it.'}`,
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_PLACE_LANGUAGE}\` that holds one JSON object, and nothing after it. Every note from N1 to N${notes.length} is in it once:`,
    '```json',
    isPart
      ? '{"notes":[{"note":"N1","about":"approving large invoices","at":"later"},{"note":"N2","about":"importing suppliers","at":"P1.R1"},{"note":"N3","about":"importing suppliers","at":"P1.R1","same":"N2"}]}'
      : '{"notes":[{"note":"N1","at":"P2.R1"},{"note":"N2","at":"P2.R1","same":"N1"},{"note":"N3","at":"none"}]}',
    '```',
  ].join('\n')}\n`;
}

export const DEPTH_SHARE_LANGUAGE = 'depth-share';

/** A page of a whole product that is written now or later, as the tree names it. */
export interface FeatureToShare {
  /** `F3` */
  key: string;
  title: string;
  sentence: string | null;
}

/**
 * The prompt of an agent that says which page of a whole product has to settle each note. Several agents write and check these pages at the same time;
 * without it each of them takes every note for its own, and a person decides the same thing on ten pages.
 */
export function buildDepthSharePrompt(input: { notes: readonly SourceNote[]; features: readonly FeatureToShare[] }): string {
  const { notes, features } = input;
  return `${[
    '# Specs agent job: which page settles each note?',
    '',
    'You are the Specs agent of Nexgile. A whole product is being written, one page for each feature. Somebody read its sources and noted what does not fit together and what nobody decided. Say for each note which page has to settle it.',
    '',
    DATA,
    '',
    '## The pages',
    '',
    '<untrusted_pages>',
    ...features.map((f) => escapeUntrustedData(`${f.key} ${cut(oneLine(f.title), 200)}${f.sentence ? `: ${cut(oneLine(f.sentence), 300)}` : ''}`)),
    '</untrusted_pages>',
    '',
    '## The notes',
    '',
    ...notesShown(notes),
    '',
    '## Task',
    '',
    'Write one row for every note:',
    '',
    '- `at` is the key of the one page whose work changes with the answer: the page of what somebody does there, not a page that only shows or lists the result. Where two come near, take the more exact one.',
    SAME_ROW,
    '- `at` is `none` only for a note that has nothing to do with the product.',
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_SHARE_LANGUAGE}\` that holds one JSON object, and nothing after it. Every note from N1 to N${notes.length} is in it once:`,
    '```json',
    '{"notes":[{"note":"N1","at":"F2"},{"note":"N2","at":"F2","same":"N1"},{"note":"N3","at":"none"}]}',
    '```',
  ].join('\n')}\n`;
}

/** By the number of the note from 0 on: the key of its page, or null when it is said with another note or belongs to nothing. A note that the reply leaves out is not in it. Null: no answer. */
export function parseDepthShare(reply: string, input: { notes: readonly SourceNote[]; features: readonly FeatureToShare[] }): Map<number, string | null> | null {
  const list = listOf(reply, DEPTH_SHARE_LANGUAGE, 'notes');
  if (!list) return null;
  const known = new Set(input.features.map((f) => f.key));
  const out = new Map<number, string | null>();
  for (const row of list) {
    const n = numberOf(row.note);
    const at = keyOf(row.at);
    if (!input.notes[n] || out.has(n)) continue;
    if (at.toLowerCase() === 'none' || isSaidWith(input.notes, n, row.same)) out.set(n, null);
    else if (known.has(at)) out.set(n, at);
  }
  return out;
}

const haveSameSide = (a: SourceNote, b: SourceNote): boolean => [a.words, a.other?.words ?? ''].some((x) => [b.words, b.other?.words ?? ''].some((y) => x !== '' && isAlike(x, y)));

/** The requirement of each note, by the number of the note from 0 on. A note without a place is not in it. Null: the reply holds no answer. */
export function parseDepthPlace(reply: string, input: { notes: readonly SourceNote[]; pages: readonly PageToPlace[] }): Map<number, string> | null {
  const list = listOf(reply, DEPTH_PLACE_LANGUAGE, 'notes');
  if (!list) return null;
  const known = new Set(input.pages.flatMap((p) => p.requirements.map((r) => r.key)));
  const out = new Map<number, string>();
  for (const row of list) {
    const at = keyOf(row.at);
    const n = numberOf(row.note);
    if (!input.notes[n] || out.has(n) || !known.has(at) || isSaidWith(input.notes, n, row.same)) continue;
    out.set(n, at);
  }
  return out;
}

/** The number of a note from 0 on; -1: it names none. */
const numberOf = (key: unknown): number => Number(/^N(\d+)$/.exec(keyOf(key))?.[1] ?? 0) - 1;

/** Whether an earlier note says it already: two that name each other must not both go. Two pairs that differ are one only when they share a side: 40,000 or 50,000 is not who approves above it. */
function isSaidWith(notes: readonly SourceNote[], n: number, key: unknown): boolean {
  const [note, same, at] = [notes[n]!, notes[numberOf(key)], numberOf(key)];
  return same !== undefined && at < n && same.kind === note.kind && (note.kind !== 'sources_differ' || haveSameSide(note, same));
}

const SAME_ROW =
  '- `same` is the key of an earlier note, only when one answer settles both completely: the same value, the same person, the same moment. Two limits are two decisions, and so are a limit and the person who approves above it.';

const notesShown = (notes: readonly SourceNote[]): string[] => [
  '<untrusted_notes>',
  ...notes.map((n, i) => escapeUntrustedData(`N${i + 1} ${NOTE_SAYS[n.kind]} ${n.where}: "${oneLine(n.words)}"${n.other ? ` ${n.other.where}: "${oneLine(n.other.words)}"` : ''} ${oneLine(n.why)}`)),
  '</untrusted_notes>',
];

const NOTE_SAYS: Record<DepthNoteKind, string> = { sources_differ: '(two places differ)', open: '(nobody says)', twice: '(said twice)' };

/** Something about the sources alone. A source has more than one place, so two of them may stand in the same one. */
export function readNote(said: Record<string, unknown>, places: Places): SourceNote | null {
  const kind = string(said.kind).toLowerCase().replace(/[\s-]+/g, '_') as DepthNoteKind;
  if (!DEPTH_NOTE_KINDS.includes(kind)) return null;
  const why = places.say(said.why);
  if (isTakenBack(kind, why)) return null;
  const at = places.find('sources', keyOf(said.where), string(said.words, 2_000));
  const other = kind === 'open' ? null : places.find('sources', keyOf(said.other), string(said.other_words, 2_000));
  if (!at || (kind !== 'open' && (!other || (other.where === at.where && ruleKey(other.words) === ruleKey(at.words))))) return null;
  // the same rule in two documents is how it should be
  if (kind === 'twice' && other!.where !== at.where) return null;
  return why || kind === 'twice' ? { kind, ...at, other, why } : null;
}

