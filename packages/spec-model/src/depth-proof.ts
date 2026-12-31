/**
 * A second look at what the reader of the check of depth says (#2415, docs/specs/checks.md#is-it-complete).
 *
 * Whoever goes through five requirements with thirteen cases each is too kind in one of five: "answered" by a sentence that is
 * about something else, "not needed" because there is no screen. Asked about these claims alone, one by one, the same model sees
 * nearly all of them. So each claim is asked about once more before it counts, and one that does not hold is a gap like any other.
 * That look is as strict as the first one is kind: when the writer finds the case answered or not needed too, two of three say so,
 * and that settles it. It writes without having heard the first reader, or it would only agree.
 *
 * Pure and browser-safe.
 */
import { answerNow, caseLines, cut, DATA, DEPTH_CHARS, keyOf, listOf, oneLine, pageLines, placesOf, type AskedCase, type DepthPage } from './depth-shown.ts';
import { escapeUntrustedData } from './untrusted.ts';

/** What somebody says of one case of a requirement. */
export interface DepthClaim {
  /** `C3` */
  key: string;
  requirement: string;
  caseId: string;
  /** `asked`: one question that somebody wrote for another gap is said to ask this one too. */
  is: 'answered' | 'not_needed' | 'asked';
  /** The criterion, for `answered`. */
  where: string;
  /** Its words, the reason, or the question. */
  words: string;
}

/** Claims in one question: those of about eight requirements. The page stands in each question once, and its claims cost little beside it. */
export const DEPTH_PROOF_BATCH = 100;

/** That a requirement says its normal way is true of nearly each of them: this claim is not worth a question. */
export const isWorthProof = (caseId: string, is: DepthClaim['is']): boolean => is !== 'answered' || caseId !== 'normal_way';

export const DEPTH_PROOF_LANGUAGE = 'depth-proof';

const SAYS: Readonly<Record<DepthClaim['is'], (c: DepthClaim) => string>> = {
  answered: (c) => `answered by ${c.where} "${c.words}"`,
  not_needed: (c) => `not needed, because: ${c.words}`,
  asked: (c) => `asked by the question: ${c.words}`,
};

export function buildDepthProofPrompt(input: { page: DepthPage; claims: readonly DepthClaim[]; cases: readonly AskedCase[]; language: string }): string {
  const { page, claims, cases, language } = input;
  return `${[
    '# Specs agent job: do these claims hold?',
    '',
    'You are the Specs agent of Nexgile. Somebody went through a page of requirements with a list of cases and says of some cases that they are answered, not needed or asked. People will build exactly what stands on the page, so a claim that does not hold hides something that nobody decided. Look at each claim by itself, and believe none before you have read the sentence.',
    '',
    '## Task',
    '',
    '- `answered by`: ask yourself what a tester could check in this case with that sentence. The claim holds when the sentence says what happens in this case, for all of it or for a part, and also when another sentence of the page says it. It does not hold when the sentence is about something else: when it says the normal way, a right, a deadline or another case, and nothing of this one can be tested with it. What holds below a limit and what holds above it often stand in two sentences: read the one after it too. A sentence of the page that says how days and amounts are written, or in which language, holds for all that the page shows.',
    '- `not needed`: the claim holds when the case cannot come up for this requirement, whatever the product is built like. It does not hold when the reason is that there is no screen, that it is only a rule, that it belongs to another part or that nobody wrote about it. Whoever keeps, compares or shows a day, a time or an amount has to say how it is written.',
    '- `asked by`: the claim holds when whoever answers the question has to say what happens in this case too. It does not hold when they could answer it and say nothing of this case.',
    '',
    'The cases:',
    '',
    caseLines(cases),
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_PROOF_LANGUAGE}\` that holds one JSON object, and nothing after it, with each claim once. Only a claim that does not hold has a \`why\`, before \`holds\`: what it leaves open, in ${language}, in 4 to 15 words:`,
    '```json',
    '{"claims":[{"claim":"C1","holds":true},{"claim":"C2","why":"…","holds":false}]}',
    '```',
    '',
    DATA,
    '',
    ...pageLines(page),
    '## The claims',
    '',
    ...claims.map((c) => `- ${c.key}: ${c.requirement}, ${c.caseId}: <untrusted_claim>${escapeUntrustedData(cut(oneLine(SAYS[c.is](c)), DEPTH_CHARS.words))}</untrusted_claim>`),
    '',
    answerNow(DEPTH_PROOF_LANGUAGE),
  ].join('\n')}\n`;
}

export interface DepthProof {
  /** What is left open, by the key of the claim. Only what is said with a reason: whoever says nothing of a claim does not refuse it. */
  refused: Map<string, string>;
  /** The claims that hold. One that is in neither was not looked at. */
  held: Set<string>;
}

export function parseDepthProof(reply: string, input: { page: DepthPage; claims: readonly DepthClaim[] }): DepthProof | null {
  const list = listOf(reply, DEPTH_PROOF_LANGUAGE, 'claims');
  if (!list) return null;
  const known = new Set(input.claims.map((c) => c.key));
  const places = placesOf(input.page);
  const refused = new Map<string, string>();
  const held = new Set<string>();
  const seen = new Set<string>();
  for (const entry of list) {
    const key = keyOf(entry.claim);
    if (!known.has(key) || seen.has(key)) continue;
    seen.add(key);
    const why = places.say(entry.why);
    if (entry.holds === false && why) refused.set(key, why);
    else if (entry.holds === true) held.add(key);
  }
  return { refused, held };
}
