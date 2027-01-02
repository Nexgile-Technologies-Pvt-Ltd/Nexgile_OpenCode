/**
 * Is a page of requirements complete? (DPH-5, docs/specs/checks.md#is-it-complete)
 *
 * An agent that did not write the page looks at each requirement with the list of cases (`requirement-cases.ts`) and the
 * sources beside it, and holds the page beside its sources; another one writes what is missing. These are their prompts and
 * how their answers are read. `depth-shown.ts` says what counts as an answer, `depth-sources.ts` reads the sources alone,
 * and `depth-course.ts` says what becomes of a requirement after each answer.
 *
 * Pure and browser-safe.
 */
import {
  answerNow, CASES_FOR_ONE_CRITERION, CASE_STATES_SAY, caseLines, cut, DEPTH_ANSWERS, DEPTH_CHARS, isSameFinding, isSameQuestion, isTakenBack, keyOf, listOf, material, NO_FINDING, oneLine, onOneSentence, placesOf, record, string,
  type AskedCase, type DepthPage, type Places, type QuotedWords, type ShownPerson, type ShownRequirement, type ToLookAt,
} from './depth-shown.ts';
import { ruleKey } from './feature-rules.ts';
import { hasTemplatePlaceholder } from './placeholders.ts';
import { splitCriterionId } from './requirement-form.ts';
import { escapeUntrustedData } from './untrusted.ts';
import { OF_A_WORD } from './word-edges.ts';

/** Requirements of one question to an agent. */
export const DEPTH_BATCH = 5;
/** What one reading of a page beside its sources may find. */
export const FINDINGS_FOR_ONE_PAGE = 20;

// ── the reader ─────────────────────────────────────────────────────────────

export const DEPTH_FINDING_KINDS = ['contradicts', 'sources_differ', 'left_out', 'open', 'twice', 'unclear', 'not_asked'] as const;
/**
 * `contradicts`: a criterion says something else than a source, or than another criterion. `sources_differ`: two sources do not fit
 * together, and the page says nothing of it. `left_out`: a source says a rule of this page, and no criterion does. `open`: a source
 * leaves open what has to be decided here. `twice`: one rule in two criteria. `unclear`: words that nobody can test.
 * `not_asked`: no source asks for this requirement.
 */
export type DepthFindingKind = (typeof DEPTH_FINDING_KINDS)[number];

export const DEPTH_LOOK_LANGUAGE = 'depth-look';

/** The prompt of the agent that did not write the page. It is not told how often the page was looked at. */
export function buildDepthLookPrompt(input: { page: DepthPage; look: readonly ToLookAt[]; cases: readonly AskedCase[]; language: string }): string {
  const { page, look, cases, language } = input;
  const same = look.every((l) => l.cases.length === cases.length);
  const said = look.flatMap((l) => (l.said ?? []).map((s) => ({ ...s, requirement: l.requirement })));
  return `${[
    '# Specs agent job: is each requirement complete?',
    '',
    'You are the Specs agent of Nexgile. Somebody else wrote the requirements at the end, and you did not. People will build exactly what stands there and nothing else, so each thing that nobody wrote down is found late and costs a lot. You find it now. Be strict and fair: do not guess in favour of the page, and do not look for faults that are not there.',
    '',
    '## Task',
    '',
    'Go through these cases for each requirement that you look at:',
    '',
    caseLines(cases),
    '',
    'Say one of these for each case:',
    '',
    `- \`answered\`: ${CASE_STATES_SAY.answered} \`where\` is the key of the criterion (\`R1.2\`), \`words\` are 4 to 12 words of it, copied letter by letter. A rule of the page that holds for everything, such as "Of two changes to one invoice the first is saved, and the second person is told", answers its case for each requirement that it covers, wherever it stands: name it. Say \`nobody\` beside such a rule only when \`why\` can name what it leaves open here. Before you say \`answered\`, read the question of the case, and then nothing but the words that you name: they have to say what happens then. A criterion that only stands near is no answer: "The desk shows the last day" does not say what happens when two people extend one book, and "Extending costs nothing" does not say how it is taken back.`,
    '- `open`: an open question of the page (`Q1`) asks what shall happen in this case. `where` is its key, `words` are copied from it.',
    `- \`not_needed\`: ${CASE_STATES_SAY.not_needed.replaceAll('"why"', '`why`')}`,
    '  The words `Not needed:` behind a case say when that is so. Ask who could notice it: somebody has to do it, see it, get it or be refused it because of this requirement. A rule that the system applies by itself is set off by what somebody did, and may be seen in a list or in a message; then that belongs to it. But a case that only another requirement of the page brings up is not needed here: say in `why` which one.',
    '  Behind each requirement that you look at stand the cases that its own words bring up. Say `not_needed` for one of these only when you can say why the words mislead.',
    '- `missing`: it can come up, no criterion says what happens, and a source does. `where` is the key of the source (`S1`), `words` are its words that say it.',
    '- `nobody`: it can come up, and neither the page nor a source says what happens. `why` names in one short sentence what has to be decided.',
    '',
    `One criterion seldom answers more than two cases, and never more than ${CASES_FOR_ONE_CRITERION}. Words that do not stand in the criterion, the question or the source that you name count as no answer.`,
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_LOOK_LANGUAGE}\` that holds one JSON object, and nothing after it. Each requirement that you look at is in it exactly once, with every one of its cases, those that are not needed too. Leave out only a \`why\` that is empty:`,
    '```json',
    `{"requirements":[{"requirement":"R1","cases":{"${cases[0]?.id ?? 'normal_way'}":{"is":"answered","where":"R1.1","words":"…"},"${cases[1]?.id ?? 'limits'}":{"is":"nobody","why":"…"},"${cases[2]?.id ?? 'nothing_yet'}":{"is":"not_needed","why":"…"}}}]}`,
    '```',
    `\`why\` is in ${language}. \`words\` stay in the language of the text they are copied from.`,
    '',
    ...material(page),
    '## The requirements that you look at',
    '',
    ...look.map((l) => {
      const likely = (l.likely ?? []).filter((id) => l.cases.includes(id));
      return `- ${l.requirement}${same ? '' : `: ${l.cases.join(', ')}`}${likely.length > 0 ? ` (its words bring up: ${likely.join(', ')})` : ''}`;
    }),
    ...(same ? [`Every one of the ${cases.length} cases for each.`] : ['Only the cases that stand behind each one, and no others.']),
    ...(said.length > 0 ? ['', 'The writer said why some cases are not needed, or quotes the words of the page that answer them. Decide yourself whether that is so. Where you still miss the answer, `why` says in one short sentence what the reason leaves open:', ...said.map((s) => `<untrusted_reason requirement="${s.requirement}" case="${s.caseId}">${escapeUntrustedData(cut(oneLine(s.why), DEPTH_CHARS.why))}</untrusted_reason>`)] : []),
    '',
    answerNow(DEPTH_LOOK_LANGUAGE),
  ].join('\n')}\n`;
}

export const DEPTH_FIND_LANGUAGE = 'depth-find';

/** The prompt of an agent that holds the whole page beside its sources. */
export function buildDepthFindPrompt(input: { page: DepthPage; language: string }): string {
  const { page, language } = input;
  const beside = page.sources.filter((s) => s.isBeside);
  return `${[
    '# Specs agent job: does the page fit its sources?',
    '',
    'You are the Specs agent of Nexgile. Somebody else wrote the requirements at the end from the sources, and you did not. You read the two beside each other and name what does not fit, and what nobody decided. The writer took what was easy to take; you look for what they passed over in silence. Be strict and fair: name nothing that is not there.',
    '',
    '## Task',
    '',
    'Go through the page from the first criterion to the last. Hold each one beside the sources and beside the other criteria: every number, date, name, role, way and word of a button. Name what you find:',
    '',
    '- `contradicts`: a criterion says something else than a source, or than another criterion: another number, date, name, role, way, order, or word of a button. `where` and `words` are the criterion; `other` and `other_words` are the source or the other criterion.',
    ...(beside.length > 0
      ? [`  The other pages of the product stand behind the page, and what they say holds too. Think of each moment that a criterion of the page speaks of, and ask whether both can hold in it. Name it as \`contradicts\` when they cannot, also when one of the two makes an exception and the other one says nothing of it: "A returned book goes back on its shelf at once" here, and "A returned book that somebody reserved stays at the desk" there. \`other\` is the key of that page, such as \`${beside[0]!.key}\`. Two pages that say the same, or that speak of different moments, are no finding.`]
      : []),
    '- `left_out`: a source says a rule of this page, and no criterion does. `where` and `words` are the source.',
    '- `twice`: two criteria say the same rule. `where` and `words` are the one that can go, `other` and `other_words` the one that stays. Not a rule and its other side: "up to 10" and "above 10" are two.',
    '- `unclear`: a criterion has words that nobody can test, such as "quickly", "relevant" or "the manager" when it can be two people. `where` and `words` are the criterion.',
    '- `not_asked`: no source asks for a whole requirement, and it does not follow from one either. What a page needs to work at all (an empty list, an error, a missing right) follows. `requirement` is enough.',
    '',
    'What is no finding:',
    '',
    ...NO_FINDING,
    '- A page that still says the old value is wrong: the decision is the `other` place.',
    '- A question that is asked on the page already.',
    '- What belongs to another page of the product.',
    '',
    `At most ${FINDINGS_FOR_ONE_PAGE}, each thing once. \`why\` says in one or two short sentences what does not fit. A page that fits its sources has none.`,
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_FIND_LANGUAGE}\` that holds one JSON object, and nothing after it. \`requirement\` is the one of the page that a finding belongs to, or comes nearest to:`,
    '```json',
    '{"findings":[{"requirement":"R1","kind":"contradicts","where":"R1.3","words":"…","other":"S2","other_words":"…","why":"…"}]}',
    '```',
    `\`why\` is in ${language}. \`words\` and \`other_words\` are 3 to 20 words in one piece, copied letter by letter from the place that is named, in its own language. A finding whose words do not stand there is thrown away.`,
    '',
    ...material(page, beside),
    `This page is only about "${escapeUntrustedData(cut(oneLine(page.title), 200))}".${page.otherPages.length > 0 ? ` The other pages of the product are: ${page.otherPages.map((name) => `"${escapeUntrustedData(cut(oneLine(name), 120))}"`).join(', ')}.` : ''}`,
    '',
    answerNow(DEPTH_FIND_LANGUAGE),
  ].join('\n')}\n`;
}

/** What a reader said of one case. */
export type LookedCase =
  | { is: 'answered' | 'open'; where: string; words: string }
  /** `isProven`: another reader was asked about this alone, and sees it so too. */
  | { is: 'not_needed'; why: string; isProven?: boolean }
  /** `source`: the words of a source that say it; null: nobody does. `first`: a reader said this, and another one refused it (`why`). */
  | { is: 'missing'; source: QuotedWords | null; why: string; first?: FirstSaid };

/** What a reader said of a case before another one refused it: answered by these words, or not needed for this reason. */
export type FirstSaid = { is: 'answered'; at: QuotedWords } | { is: 'not_needed'; why: string };

export interface LookedFinding {
  kind: DepthFindingKind;
  /** The key of a criterion, a source or the requirement. */
  where: string;
  words: string;
  other: QuotedWords | null;
  why: string;
}

/** What a reader said of the cases of one requirement. Only what counts: a case whose words do not stand in the text is not in it. */
export type Look = Map<string, LookedCase>;

const STATES: Readonly<Record<string, 'answered' | 'open' | 'not_needed' | 'missing' | 'nobody'>> = { answered: 'answered', open: 'open', question: 'open', not_needed: 'not_needed', notneeded: 'not_needed', missing: 'missing', nobody: 'nobody', no_source: 'nobody' };

function readCase(said: Record<string, unknown>, places: Places): LookedCase | null {
  const is = STATES[string(said.is ?? said.state).toLowerCase().replace(/[\s-]+/g, '_')];
  const where = keyOf(said.where);
  const words = string(said.words, 2_000);
  const why = places.say(said.why);
  switch (is) {
    case 'answered': {
      const at = places.find('criteria', where, words);
      return at && { is, ...at };
    }
    case 'open': {
      const at = places.find('page', where, words);
      return at && { is, ...at };
    }
    case 'not_needed':
      return why ? { is, why } : null;
    // words that no source has: nobody says it
    case 'missing':
      return { is, source: places.find('sources', where, words), why };
    case 'nobody':
      return { is: 'missing', source: null, why };
    default:
      return null;
  }
}

function readFinding(said: Record<string, unknown>, own: ShownRequirement, places: Places): LookedFinding | null {
  const kind = string(said.kind).toLowerCase().replace(/[\s-]+/g, '_') as DepthFindingKind;
  // where sources differ and what they leave open is noted before (`depth-sources.ts`)
  if (!DEPTH_FINDING_KINDS.includes(kind) || kind === 'sources_differ' || kind === 'open') return null;
  const why = places.say(said.why);
  if (isTakenBack(kind, why)) return null;
  if (kind === 'not_asked') return why ? { kind, where: own.key, words: '', other: null, why } : null;
  const on = kind === 'left_out' ? 'sources' : 'criteria';
  const at = places.find(on, keyOf(said.where), string(said.words, 2_000));
  if (!at) return null;
  const needsOther = kind === 'contradicts' || kind === 'twice';
  const other = needsOther ? places.find(kind === 'twice' ? 'criteria' : 'both', keyOf(said.other), string(said.other_words, 2_000)) : null;
  // two places that are one, or one that is not there, do not contradict each other
  if (needsOther && (!other || other.where === at.where)) return null;
  return why || kind === 'twice' ? { kind, ...at, other, why } : null;
}

/** Where a requirement begins in an answer, and one case with what is said of it, in which no bracket stands. */
const REQUIREMENT_IN = /"requirement"\s*:\s*"([^"\n]*)"/g;
const CASE_IN = /"([\w-]+)"\s*:\s*(\{[^{}]*\})/g;

/** The cases of an answer whose brackets do not close as they should: in one of twelve one is missing or too many, and five requirements would be read again for it. */
function casesIn(reply: string): Array<Record<string, unknown>> {
  const begins = [...reply.matchAll(REQUIREMENT_IN)];
  return begins.map((begin, i) => {
    const text = reply.slice(begin.index + begin[0].length, begins[i + 1]?.index);
    const cases = [...text.matchAll(CASE_IN)].flatMap(([, id, said]) => {
      try {
        return [[id!, JSON.parse(said!) as unknown] as const];
      } catch {
        return [];
      }
    });
    return { requirement: begin[1], cases: Object.fromEntries(cases) };
  });
}

/**
 * What a reader said of each requirement by its key. A case that it leaves out, or whose words do not stand where they
 * should, is not in it, and neither is a criterion that is said to answer too much. Null: the reply holds no answer.
 */
export function parseDepthLook(reply: string, input: { page: DepthPage; look: readonly ToLookAt[] }): Map<string, Look> | null {
  const whole = listOf(reply, DEPTH_LOOK_LANGUAGE, 'requirements', { isWhole: true });
  const list = whole ?? casesIn(reply);
  if (!whole && list.length === 0) return null;
  const places = placesOf(input.page);
  const out = new Map<string, Look>();
  for (const entry of list) {
    const key = keyOf(entry.requirement);
    const asked = input.look.find((l) => l.requirement === key);
    const own = places.requirements.get(key);
    if (!asked || !own || out.has(key)) continue;
    const cases = new Map<string, LookedCase>();
    const said = Array.isArray(entry.cases) ? new Map(entry.cases.flatMap((c) => { const r = record(c); return r ? [[string(r.case), r] as const] : [] })) : new Map(Object.entries(record(entry.cases) ?? {}).flatMap(([id, c]) => { const r = record(c); return r ? [[id, r] as const] : [] }));
    for (const id of asked.cases) {
      const one = said.get(id);
      const read = one ? readCase(one, places) : null;
      if (read) cases.set(id, read);
    }
    for (const id of onOneSentence([...cases].flatMap(([id, c]) => (c.is === 'answered' ? [{ id, where: c.where }] : [])))) cases.delete(id);
    out.set(key, cases);
  }
  return out;
}

/** What a reader found on a page, by the key of the requirement. Null: the reply holds no answer; no findings at all is one. */
export function parseDepthFind(reply: string, input: { page: DepthPage }): Map<string, LookedFinding[]> | null {
  const list = listOf(reply, DEPTH_FIND_LANGUAGE, 'findings');
  if (!list) return null;
  const places = placesOf(input.page);
  const out = new Map<string, LookedFinding[]>();
  const seen: LookedFinding[] = [];
  for (const entry of list) {
    const at = keyOf(entry.where).split('.')[0]!;
    // without a requirement it belongs to the one of its criterion, else to the first one
    const own = places.requirements.get(keyOf(entry.requirement)) ?? places.requirements.get(at) ?? input.page.requirements[0];
    const found = own && readFinding(entry, own, places);
    if (!found || seen.length >= FINDINGS_FOR_ONE_PAGE || seen.some((f) => isSameFinding(f, found))) continue;
    seen.push(found);
    out.set(own.key, [...(out.get(own.key) ?? []), found]);
  }
  return out;
}

// ── the writer ─────────────────────────────────────────────────────────────

/** What a writer is asked to close: a case that nothing answers, or something that is not right. */
export interface DepthGap {
  /** `G4` */
  key: string;
  requirement: string;
  what:
    | { caseId: string; source: QuotedWords | null; why: string; /** What the writer wrote before, which the reader found not enough. */ wrote: readonly string[]; /** Why the writer found it not needed. */ said: string; /** The reader finds it not needed (`why`), and the words of the requirement bring it up. */ doubt?: boolean; /** What one reader said before another one refused it (`why`). The writer is not told: it would agree with it, and ask half as much. */ first?: FirstSaid | null }
    | Pick<LookedFinding, 'kind' | 'where' | 'words' | 'other' | 'why'>;
}

export const DEPTH_FILL_LANGUAGE = 'depth-fill';
/** Criteria for one gap: a limit has two sides. */
export const CRITERIA_FOR_ONE_GAP = 3;

const quoted = (at: QuotedWords): string => `${at.where} says: "${escapeUntrustedData(oneLine(at.words))}"`;

function gapLines(gap: DepthGap, cases: readonly AskedCase[]): string[] {
  const { what } = gap;
  const data = (text: string) => escapeUntrustedData(oneLine(text));
  if ('caseId' in what) {
    const one = cases.find((c) => c.id === what.caseId);
    const says = what.doubt
      ? `The reader finds it not needed: ${data(what.why)} But the words of the requirement bring it up. Decide.`
      : `${what.source ? quoted(what.source) : 'The reader found no source that says it.'}${what.why ? ` The reader: ${data(what.why)}` : ''}`;
    return [
      `<untrusted_gap key="${gap.key}" requirement="${gap.requirement}" case="${what.caseId}">`,
      `${one?.name ?? what.caseId}: ${one?.question ?? ''} ${says}`,
      ...what.wrote.map((text) => `You wrote for it, and the reader finds that it does not answer the case: ${data(text)}`),
      ...(what.said ? [`You said that it is not needed, and the reader does not agree. Your reason: ${data(what.said)}`] : []),
      '</untrusted_gap>',
    ];
  }
  return [
    `<untrusted_gap key="${gap.key}" requirement="${gap.requirement}" finding="${what.kind}">`,
    [what.words ? quoted(what) : `The whole requirement ${what.where}.`, ...(what.other ? [quoted(what.other)] : []), ...(what.why ? [`The reader: ${escapeUntrustedData(oneLine(what.why))}`] : [])].join(' '),
    '</untrusted_gap>',
  ];
}

/** The prompt of the agent that closes what the reader found. */
/** `isPart`: this page is written before the others of its product, so what is about another part of it waits for the page about that. */
export function buildDepthFillPrompt(input: { page: DepthPage; gaps: readonly DepthGap[]; cases: readonly AskedCase[]; people: readonly ShownPerson[]; language: string; isPart?: boolean }): string {
  const { page, gaps, cases, people, language, isPart = false } = input;
  const named = new Set(gaps.flatMap(({ what }) => ('kind' in what && what.other ? [what.other.where] : [])));
  const beside = page.sources.filter((s) => s.isBeside && named.has(s.key));
  const decisions = page.sources.flatMap((s) => (s.isDecision ? [s.key] : []));
  return `${[
    '# Specs agent job: close the gaps of a page of requirements',
    '',
    'You are the Specs agent of Nexgile. A reader who did not write the page at the end went through it with a list of cases and with the sources, and found the gaps behind it. Close each of them: with a criterion where the sources say what holds, and with a question to a person where nobody says it. People build exactly what stands there, so a rule that you make up is worse than a question.',
    '',
    '## Task',
    '',
    'For each gap, choose one:',
    '',
    `- **\`criteria\`**: one criterion that closes it, at most ${CRITERIA_FOR_ONE_GAP} when one cannot (a limit has two sides). Only what the sources or the page say, or what follows from it without any choice: who may do something also says that others are refused. When only the words of a message or the place of a button are unknown, write what happens and leave them out.`,
    `  - \`text\` is one sentence in the form and the words that the criteria of the page have, in ${language}: one condition, one thing that the system does, and nothing that a test cannot tell. Name numbers, buttons, messages, roles and times exactly as the source does. Never make one up. No number or key in front.`,
    '  - `from` is the key of the source that says it (`S2`), or of the criterion that it follows from (`R1.2`), and `words` are 4 to 25 words of it, copied letter by letter. A criterion without such words is thrown away.',
    '- **`question`**: nobody says it, or two sources say different things and none of them is the later decision. `question` is one short question that somebody understands who has not read the page: "What happens to a voucher when the order is given up?" `why` says in one sentence what is known, and where nothing stands: "Handbook, meeting and code do not say." `answers` are two or three that a sensible team could give, each really another decision: `title` in at most 6 words ("Give it back"), `text` the criterion that would then stand on the page. `who` is the key of the person who most likely knows, by their role or by what they said in a source; leave it out when nobody stands out.',
    '- **`not_needed`**: the case cannot come up here, whatever is built: not for the one who sets it off, not on a screen, in a list or in a message where somebody meets it, and not when a number, a date or another system behind it is wrong or away. Two people do nothing at the same moment where the page lets one of them act only after the other. `why` says it in one sentence.',
    '- **`answered`**: a criterion of the page says what happens in the case, at this requirement or as a rule that holds for everything, and the reader passed over it. `where` is its key, `words` are 4 to 25 words of it, copied letter by letter. Do not ask a person what the page says already. When an open question of the page asks the same, `where` is its key (`Q2`) and `words` are its words: nobody is asked twice.',
    '- **`change`**: a criterion says something wrong, or nobody can test it, and a source says what is right. `where` is the key of the criterion, `text` the whole criterion as it should stand, with nothing else changed, and `from` and `words` as above.',
    ...(beside.length > 0
      ? ['  A gap can name another page of the product, which stands behind the page. When that page makes an exception that the criterion leaves out, change the criterion so that it says the exception, with that page as `from`. When it is the criterion that makes the exception, or when nothing says which of the two holds, it is a `question`: which one holds in that moment.']
      : []),
    '- **`remove`**: the same rule stands twice. `where` is the criterion that can go.',
    '- **`nothing`**: the reader is wrong about a finding, or two sources differ and the page already says the one that holds, because it was decided later or by the one who decides. Look at the source yourself. `why` says why. Not for a case.',
    ...(decisions.length > 0
      ? [`- **\`decided\`**: a source and another one differ, or a source leaves something open, and a person of the project decided it since (${decisions.join(', ')}). The page says what they decided, or does not have to say it. \`where\` is the key of that source, and \`words\` are 4 to 25 words of the decision, copied letter by letter. When the page says something else than the decision, it is a \`change\` with that source as \`from\`. Not for a case.`]
      : []),
    ...(isPart
      ? ['  It is also `nothing` when a finding is about another part of the product: what the page says that is not part of it, or a step before or after its requirements. These pages are only a part of the product, and that question has its turn with the page about it.']
      : []),
    '',
    'Somebody has to answer each question, so ask only what changes what is built, and as few as you can. When one answer settles several gaps, also at different requirements, ask it once and name the other gaps in `also`. Read the words of each of those gaps again first: whoever has the answer must know what holds there too. "Can a file come in another way?" says nothing about two people who import at the same moment, so that gap gets a question of its own. Ask no two questions about the same thing, and nothing that the page or a source answers or that the page asks already: that gap is `answered`, with the key and the words of the question that stands there. When one criterion closes several gaps, write it once and name the others in `also`: only there you say that the answer to one gap closes another one.',
    '',
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${DEPTH_FILL_LANGUAGE}\` that holds one JSON object, and nothing after it. Each gap is in it once, by its own key or in \`also\`:`,
    '```json',
    '{"gaps":[{"gap":"G1","do":"criteria","criteria":[{"text":"…","from":"S2","words":"…"}]},{"gap":"G2","do":"question","question":"…","why":"…","answers":[{"title":"…","text":"…"},{"title":"…","text":"…"}],"who":"P1","also":["G5"]},{"gap":"G3","do":"not_needed","why":"…"},{"gap":"G4","do":"change","where":"R1.3","text":"…","from":"S1","words":"…"}]}',
    '```',
    `Everything that you write is in ${language}; \`words\` stay as they are in the source.`,
    '',
    ...material(page, beside),
    ...(people.length > 0 ? ['## Who could know', '', '<untrusted_people>', ...people.map((p) => `${p.key} ${escapeUntrustedData(cut(oneLine(p.name), DEPTH_CHARS.who))}: ${escapeUntrustedData(cut(oneLine(p.role), DEPTH_CHARS.who))}`), '</untrusted_people>', ''] : []),
    '## The gaps',
    '',
    ...gaps.flatMap((g) => gapLines(g, cases)),
    '',
    answerNow(DEPTH_FILL_LANGUAGE),
  ].join('\n')}\n`;
}

export interface WrittenCriterion {
  text: string;
  /** The source or the criterion that it rests on, with its words. */
  from: QuotedWords;
}

export interface DepthAnswerChoice {
  title: string;
  /** The criterion that would stand on the page. */
  text: string;
}

export interface DepthQuestion {
  question: string;
  why: string;
  answers: DepthAnswerChoice[];
  /** The key of a person who may know; the one who keeps the question knows them by it. */
  who: string | null;
}

/** What another criterion of the page can answer: that something is left out, open, or asked by nobody, and not that a criterion is wrong. An open question can also ask what is unclear. */
const CLOSED_BY: Readonly<Record<'answered' | 'asked', ReadonlySet<DepthFindingKind>>> = {
  answered: new Set(['left_out', 'open', 'not_asked', 'sources_differ']),
  asked: new Set(['left_out', 'open', 'not_asked', 'sources_differ', 'unclear']),
};
const canClose = (what: DepthGap['what'], by: 'answered' | 'asked'): boolean => 'caseId' in what || CLOSED_BY[by].has(what.kind);

export type Filled =
  | { do: 'criteria'; criteria: WrittenCriterion[] }
  | { do: 'question'; question: DepthQuestion }
  | { do: 'not_needed'; why: string }
  /** A criterion of the page says it already. */
  | { do: 'answered'; where: string; words: string }
  /** An open question of the page asks it already. */
  | { do: 'asked'; where: string; words: string }
  /** `isDecided`: the source is what a person decided. */
  | { do: 'change'; where: string; text: string; from: QuotedWords; isDecided?: true }
  /** Two sources differ, and a person decided which one holds: the words of that decision. */
  | { do: 'decided'; where: string; words: string }
  | { do: 'remove'; where: string }
  | { do: 'nothing'; why: string };

export interface FilledGap {
  gap: string;
  /** The first gap of the answer that named this one in `also`: what it wrote closes both, and is written once. */
  with: string | null;
  filled: Filled;
}

/** A sign of a list or a key that a writer put before the words although it was asked not to. */
const LIST_SIGN = /^[-*+•]\s+/;
const KEY = /^(?:\*\*)?(?:[RGQS]\d+(?:\.\d+)?(?:\*\*)?(?:\s*[:.)])?\s+|\d+(?:\.\d+)*(?:\*\*)?\s*[:.)]\s+)/;
const GAP_KEYS = new RegExp(String.raw`(?<!${OF_A_WORD})G\d+(?!\d)`, 'giu');
/** Words that Markdown reads as something else than a sentence when they begin a line of a list. */
const BLOCK = /^\s*(?:#{1,6}(?:\s|$)|>|`{3}|~{3}|\||<)/;

/** Fewer words are the beginning of a sentence that a model did not finish: "WHEN SAME_THING". */
const WORDS_OF_A_CRITERION = 4;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const hasWords = (text: string): boolean => {
  let n = 0;
  for (const part of segmenter.segment(text)) if (part.isWordLike && ++n === WORDS_OF_A_CRITERION) return true;
  return false;
};

/** A criterion as it can stand in a list: one line, without a number of its own. '' for anything else. */
export function criterionText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let text = oneLine(value).replace(LIST_SIGN, '').replace(KEY, '');
  text = splitCriterionId(text).rest.trim();
  return text === '' || [...text].length > DEPTH_CHARS.criterion || BLOCK.test(text) || hasTemplatePlaceholder(text) || !/\p{L}/u.test(text) || !hasWords(text) ? '' : text;
}

/** Two criteria with the same one say the same: a full stop at the end changes nothing. */
const sayingOf = (text: string): string => ruleKey(text.replace(/[\s.;]+$/, ''));

function readQuestion(said: Record<string, unknown>, people: readonly ShownPerson[], places: Places): DepthQuestion | null {
  const question = places.say(said.question, DEPTH_CHARS.question);
  const written = (text: unknown) => places.say(criterionText(text), 2 * DEPTH_CHARS.criterion);
  const answers: DepthAnswerChoice[] = [];
  for (const a of Array.isArray(said.answers) ? said.answers : []) {
    const r = record(a);
    const title = r ? places.say(r.title, DEPTH_CHARS.title) : '';
    const text = r ? written(r.text) : '';
    if (title && text && !answers.some((b) => sayingOf(b.title) === sayingOf(title) || sayingOf(b.text) === sayingOf(text)) && answers.length < DEPTH_ANSWERS.max) answers.push({ title, text });
  }
  const who = keyOf(said.who);
  if (!/\p{L}/u.test(question)) return null;
  // one answer is no choice: then the person says it in their own words
  return { question, why: places.say(said.why), answers: answers.length >= DEPTH_ANSWERS.min ? answers : [], who: people.some((p) => p.key === who) ? who : null };
}

/**
 * What a writer said of each gap. What cannot stand on the page is left out, and so is a criterion that rests on no words of
 * a source or of the page: such a gap is asked about again. Null: the reply holds no answer.
 */
export function parseDepthFill(reply: string, input: { page: DepthPage; gaps: readonly DepthGap[]; people: readonly ShownPerson[] }): FilledGap[] | null {
  const list = listOf(reply, DEPTH_FILL_LANGUAGE, 'gaps');
  if (!list) return null;
  const places = placesOf(input.page);
  const gaps = new Map(input.gaps.map((g) => [g.key, g]));
  const criteria = new Map(input.page.requirements.flatMap((r) => r.criteria.map((c) => [c.key, c.text] as const)));
  const known = new Set([...criteria.values()].map(sayingOf));
  const decisions = new Set(input.page.sources.flatMap((s) => (s.isDecision ? [s.key] : [])));
  const out: FilledGap[] = [];
  const done = new Set<string>();
  const written = (text: unknown) => places.say(criterionText(text), 2 * DEPTH_CHARS.criterion);
  const rests = (said: Record<string, unknown>) => places.find('both', keyOf(said.from), string(said.words, 2_000));

  /** The one other gap that an answer names: "The question about it is asked once for G3". */
  const closerOf = (said: Record<string, unknown>, own: string): string | null => {
    const { gap: _own, ...rest } = said;
    const named = new Set((JSON.stringify(rest).match(GAP_KEYS) ?? []).map((k) => k.toUpperCase()).filter((k) => k !== own && gaps.has(k)));
    return named.size === 1 ? [...named][0]! : null;
  };

  const read = (gap: DepthGap, said: Record<string, unknown>): Filled | null => {
    const isCase = 'caseId' in gap.what;
    switch (string(said.do).toLowerCase().replace(/[\s-]+/g, '_')) {
      case 'criteria':
      case 'criterion': {
        const all = Array.isArray(said.criteria) ? said.criteria : [said];
        const some = all.flatMap((c): WrittenCriterion[] => {
          const r = record(c);
          const text = r ? written(r.text) : '';
          const from = r && text ? rests(r) : null;
          return from && !known.has(sayingOf(text)) ? [{ text, from }] : [];
        }).filter((c, i, read) => read.findIndex((o) => sayingOf(o.text) === sayingOf(c.text)) === i).slice(0, CRITERIA_FOR_ONE_GAP);
        return some.length > 0 ? { do: 'criteria', criteria: some } : null;
      }
      case 'question': {
        const question = readQuestion(said, input.people, places);
        const there = question && input.page.questions.find((q) => !q.isOurs && isSameQuestion(q.text, question.question));
        return there && canClose(gap.what, 'asked') ? { do: 'asked', where: there.key, words: cut(oneLine(there.text), DEPTH_CHARS.words) } : question && { do: 'question', question };
      }
      case 'not_needed': {
        const why = places.say(said.why);
        return why ? { do: isCase ? 'not_needed' : 'nothing', why } : null;
      }
      case 'answered': {
        const named = (keys: 'criteria' | 'questions') => places.find(keys, keyOf(said.where), string(said.words, 2_000));
        const at = canClose(gap.what, 'answered') ? named('criteria') : null;
        if (at) return { do: 'answered', ...at };
        const question = canClose(gap.what, 'asked') ? named('questions') : null;
        return question && { do: 'asked', ...question };
      }
      case 'change': {
        const where = keyOf(said.where);
        const text = written(said.text);
        const from = rests(said);
        return !isCase && criteria.has(where) && text && from && sayingOf(text) !== sayingOf(criteria.get(where)!) ? { do: 'change', where, text, from, ...(decisions.has(from.where) ? { isDecided: true as const } : {}) } : null;
      }
      case 'decided': {
        const at = isCase ? null : places.find('sources', keyOf(said.where), string(said.words, 2_000));
        return at && decisions.has(at.where) ? { do: 'decided', ...at } : null;
      }
      case 'remove': {
        const where = keyOf(said.where);
        return 'kind' in gap.what && gap.what.kind === 'twice' && (where === gap.what.where || where === gap.what.other?.where) ? { do: 'remove', where } : null;
      }
      case 'nothing': {
        const why = places.say(said.why);
        if (!why || !('caseId' in gap.what)) return why ? { do: 'nothing', why } : null;
        // of a case it says that the reader is wrong who misses something: then what the first one said holds
        const { first } = gap.what;
        return first?.is === 'answered' && criteria.has(first.at.where) ? { do: 'answered', ...first.at } : closerOf(said, gap.key) ? null : { do: 'not_needed', why };
      }
      default:
        return null;
    }
  };
  const isClosedBy = (also: DepthGap, by: DepthGap, filled: Filled): boolean =>
    // a criterion stands at one requirement
    filled.do === 'question' || (filled.do === 'criteria' && also.requirement === by.requirement) || ((filled.do === 'answered' || filled.do === 'asked') && canClose(also.what, filled.do));

  for (const entry of list) {
    const gap = gaps.get(keyOf(entry.gap));
    if (!gap || done.has(gap.key)) continue;
    const filled = read(gap, entry);
    if (!filled) continue;
    done.add(gap.key);
    out.push({ gap: gap.key, with: null, filled });
    // only what can close more than one gap, and only gaps that are asked about
    for (const other of Array.isArray(entry.also) ? entry.also : []) {
      const key = keyOf(other);
      const also = gaps.get(key);
      if (!also || done.has(key) || !isClosedBy(also, gap, filled)) continue;
      done.add(key);
      out.push({ gap: key, with: gap.key, filled });
    }
  }
  // a gap whose own answer only names the one that closes it
  for (const entry of list) {
    const gap = gaps.get(keyOf(entry.gap));
    const by = gap && !done.has(gap.key) ? out.find((o) => o.gap === closerOf(entry, gap.key)) : undefined;
    if (!gap || !by || !isClosedBy(gap, gaps.get(by.with ?? by.gap)!, by.filled)) continue;
    done.add(gap.key);
    out.push({ gap: gap.key, with: by.with ?? by.gap, filled: by.filled });
  }
  return out;
}
