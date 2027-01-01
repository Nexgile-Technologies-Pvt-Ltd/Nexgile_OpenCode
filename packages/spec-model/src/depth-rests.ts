/**
 * The last look of the check of depth (#2287, docs/specs/checks.md#is-it-complete): does a criterion say only what its sources say?
 *
 * Whoever writes a page out of a brief names a source beside nearly each criterion, and goes one step further than it in one of five: the brief says
 * "within three working days", and the criterion says when those days begin. Beside a source this reads like a fact that somebody gave. So each criterion
 * that names a source and no conclusion of the agent's own is held against all sources once more, and one that goes further is marked as concluded, with
 * what the agent added. The criterion stays, and so does its source: a person sees which part is still theirs to decide.
 *
 * Pure and browser-safe.
 */
import { answerNow, cut, DATA, DEPTH_CHARS, keyOf, listOf, oneLine, pageLines, placesOf, sourceLines, type DepthPage } from './depth-shown.ts';
import { RULE_REASON_MAX_CHARS } from './rule-certainty.ts';
import { escapeUntrustedData } from './untrusted.ts';

/** A criterion that names a source, and does not say that the agent concluded any of it. */
export interface RestingCriterion {
  /** `R1.2` */
  key: string;
  /** The words of the sources that it names. */
  on: readonly string[];
}

/**
 * Criteria in one question. Whoever goes through forty at once is kind to the later ones: on a page of 49 a real model named 14 of those that a second
 * one finds in no source, and 19 of them ten at a time. The sources and the page stand first, so that the further questions cost next to nothing.
 */
export const DEPTH_RESTS_BATCH = 10;

export const DEPTH_RESTS_LANGUAGE = 'depth-rests';

/** Words that are shown of the sources that a criterion names: all of them stand above in full. */
const ON_CHARS = 240;

export function buildDepthRestsPrompt(input: { page: DepthPage; criteria: readonly RestingCriterion[]; language: string }): string {
  const { page, criteria, language } = input;
  return `${[
    '# Specs agent job: what did the writer add?',
    '',
    'You are the Specs agent of Nexgile. Somebody wrote a page of requirements out of the sources below, and put a source beside each criterion. People take such a criterion for something that a document says or that a person decided, and they do not look at it again. But a writer goes further than the source in one criterion of five without noticing. Find those: they stay on the page, and are marked as the conclusion of the writer.',
    '',
    '## Task',
    '',
    'Go through the criteria that are listed at the end, one by one. Take each apart: when, who, what happens, to whom, what is shown or kept, which number. Then do three things, in this order:',
    '',
    '1. `part`: the part of the criterion that the sources support least, letter by letter from the criterion, 3 to 20 words. There always is one, also where all of it is supported.',
    '2. `source`: the words of the sources that come nearest to this part, letter by letter, from any of them and not only from the words that the criterion names.',
    '3. `said`: whether these words say the part.',
    '   - `true`: they say it, in whatever words or language, or it is a plain consequence that no reader would dispute: where a person may approve, what was approved is marked as approved; where a source sets a limit, up to it something is accepted, and above it refused with the reason. The usual form is no addition either: WHEN and THEN, "the system shall", the name of the product, of a page or of a button.',
    '   - `false`: they say something near it, or name the same thing in passing, and somebody still had to decide the part: a number, a limit, a time or when it begins, a right, a person, a step, a message, a record, what a screen shows, what is refused, or what happens in a case that the sources do not speak of. Common sense is no source, however sensible the part is.',
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_RESTS_LANGUAGE}\` that holds one JSON object, and nothing after it, with each criterion of the list once. Only where \`said\` is false there is a \`why\`, in ${language}, in one sentence of 8 to 25 words: what the sources say, and what they leave open. People read it beside the criterion: no keys such as R1.2 or S1 in it.`,
    '```json',
    '{"criteria":[{"criterion":"R1.1","part":"…","source":"…","said":true},{"criterion":"R1.2","part":"…","source":"…","said":false,"why":"…"}]}',
    '```',
    '',
    DATA,
    '',
    ...sourceLines(page.sources.filter((s) => !s.isBeside), page.sourcesLeftOut),
    ...pageLines(page),
    '## The criteria to go through',
    '',
    ...criteria.map((c) => `- ${c.key} names: ${c.on.map((w) => `<untrusted_words>${escapeUntrustedData(cut(oneLine(w), ON_CHARS))}</untrusted_words>`).join(' and ')}`),
    '',
    answerNow(DEPTH_RESTS_LANGUAGE),
  ].join('\n')}\n`;
}

/** What the writer added, by the key of the criterion. Only what is said with words of the criterion and a reason: anything else marks nothing. */
export function parseDepthRests(reply: string, input: { page: DepthPage; criteria: readonly RestingCriterion[] }): Map<string, string> | null {
  const list = listOf(reply, DEPTH_RESTS_LANGUAGE, 'criteria');
  if (!list) return null;
  const asked = new Set(input.criteria.map((c) => c.key));
  const places = placesOf(input.page);
  const further = new Map<string, string>();
  for (const entry of list) {
    const key = keyOf(entry.criterion);
    if (!asked.has(key) || entry.said !== false || further.has(key)) continue;
    const why = places.say(entry.why, RULE_REASON_MAX_CHARS);
    const words = typeof entry.part === 'string' ? cut(oneLine(entry.part), DEPTH_CHARS.words) : '';
    if (why && places.find('criteria', key, words)?.where === key) further.set(key, why);
  }
  return further;
}
