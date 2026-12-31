/**
 * What becomes of a requirement after each answer of the check of depth (DPH-5, docs/specs/checks.md#is-it-complete).
 *
 * One agent looks, another one writes what is missing, the first one looks again, at most `DEPTH_ROUNDS` times. What the two
 * do not settle becomes a question for a person. A judgement without words that stand there is asked for once more, and then
 * the case is "not looked at", never "answered".
 *
 * Plain functions on plain data, which are kept as JSON between two answers. Pure and browser-safe.
 */
import type { DepthQuestion, Filled, FirstSaid, Look, LookedFinding } from './depth-check.ts';
import { cut, DEPTH_CHARS, isAlike, isSameFinding, type QuotedWords } from './depth-shown.ts';

/** How often a requirement is looked at before what is left becomes a question. */
export const DEPTH_ROUNDS = 3;
/** How often one step is asked for when an answer says nothing usable. */
export const DEPTH_TRIES = 2;

/** `look`: waits for a reader. `gap`: waits for a writer; at the end nobody closed it. The others are how it ended. */
export type CaseIs = 'look' | 'gap' | 'answered' | 'question' | 'not_needed' | 'not_looked';

export interface CaseCourse {
  is: CaseIs;
  /** The criterion that answers it, or the question of the page that asks it, with its words. */
  at: QuotedWords | null;
  /** Why it is not needed, or what the last reader misses. */
  why: string;
  /** The words of a source that say it. */
  source: QuotedWords | null;
  /** What the writer wrote for it. */
  wrote: string[];
  /** Why the writer finds it not needed, or the words that it finds an answer. */
  said: string;
  /** The criterion with these words. */
  claim?: QuotedWords | null;
  /** The reader finds it not needed (`why`), and the words of the requirement bring it up: it counts when the writer says so too. */
  doubt: boolean;
  /**
   * What a reader said and another one refused (`why`): the writer decides between them. Without a `why` nobody refused it, and only its words say nothing of
   * the case: it counts when the writer says nothing either.
   */
  first?: FirstSaid | null;
  /** What a person is asked. */
  question: AskedQuestion | null;
}

export interface AskedQuestion extends Omit<DepthQuestion, 'who'> {
  who: string | null;
  /** The other cases and findings of the page that the same question is about have this key too. */
  key: string;
  /** With a question that no agent wrote: both agents had their say and did not agree. */
  reasons: { writer: string; reader: string } | null;
  /** Its comment, once it stands in a document. */
  threadId?: string;
}

/** `gap`: waits for a writer. `changed`: the page says it now. `told`: a person has to see it. `none`: the writer found that it is no mistake. */
export type FindingIs = 'gap' | 'changed' | 'question' | 'told' | 'none';

export interface FindingCourse extends LookedFinding {
  is: FindingIs;
  /** What the writer says of it, or what it offers: the whole criterion anew. */
  said: string;
  offer: { where: string; text: string | null } | null;
  question: AskedQuestion | null;
  /** Its comment, once a person was told of it in a document. */
  threadId?: string;
}

export type DepthStep = 'look' | 'fill' | 'done';

export interface RequirementCourse {
  step: DepthStep;
  /** How often it was looked at. */
  rounds: number;
  /** Answers in a row that said nothing usable of a part of it. */
  tries: number;
  cases: Record<string, CaseCourse>;
  findings: FindingCourse[];
}

/** `S2`: a source of the check, and no criterion. */
const SOURCE_KEY = /^S\d+$/;

const NEW_CASE: CaseCourse = { is: 'look', at: null, why: '', source: null, wrote: [], said: '', doubt: false, question: null };

/** A requirement that nobody looked at yet. `cases`: those to ask about, without the ones that a person answered. */
export function newCourse(cases: readonly string[]): RequirementCourse {
  return { step: 'look', rounds: 0, tries: 0, cases: Object.fromEntries(cases.map((id) => [id, { ...NEW_CASE, wrote: [] }])), findings: [] };
}

const casesWith = (c: RequirementCourse, is: CaseIs): string[] => Object.keys(c.cases).filter((id) => c.cases[id]!.is === is);
/** The cases that a reader is asked about. */
export const casesToLookAt = (c: RequirementCourse): string[] => (c.step === 'look' ? casesWith(c, 'look') : []);

/** The question that is left when the two did not agree, or when the writer said nothing. `ask`: the case's own question. */
function leftOver(ask: string, one: CaseCourse, key: string): AskedQuestion {
  const writer = one.said || one.wrote.join(' ');
  return { question: ask, why: one.why, answers: [], who: null, key, reasons: writer ? { writer: cut(writer, DEPTH_CHARS.why), reader: one.why } : null };
}

/** A gap of which the readers did not say that it is one, when nobody closes it: it is what they said. Null: it is a gap. */
function asTheySaid(one: CaseCourse): CaseCourse | null {
  if (one.doubt) return { ...one, is: 'not_needed', doubt: false };
  return one.first?.is === 'answered' && one.why === '' ? { ...one, is: 'answered', at: one.first.at, first: null } : null;
}

/** What nobody closed after the last round: a question for each case, and a word to a person for each finding. */
function leaveToPeople(c: RequirementCourse, askOf: (caseId: string) => string): RequirementCourse {
  const left = (id: string, one: CaseCourse): CaseCourse => asTheySaid(one) ?? { ...one, is: 'question', question: leftOver(askOf(id), one, `left:${id}`) };
  const cases = Object.fromEntries(Object.entries(c.cases).map(([id, one]) => [id, one.is === 'gap' ? left(id, one) : one]));
  return { ...c, step: 'done', tries: 0, cases, findings: c.findings.map((f) => (f.is === 'gap' ? { ...f, is: 'told' } : f)) };
}

const hasGaps = (c: RequirementCourse): boolean => Object.values(c.cases).some((one) => one.is === 'gap') || c.findings.some((f) => f.is === 'gap');

export interface CourseOptions {
  /** A case's question in the words of the project's list. */
  askOf: (caseId: string) => string;
  /** Whether the words of the requirement bring a case up (`caseApplies`). */
  isLikely: (caseId: string) => boolean;
}

/** Whether a reader that still misses something says why, or names a place that it did not name before. */
const saysMore = (said: { why: string; source: QuotedWords | null }, before: CaseCourse): boolean =>
  said.why !== '' || (said.source !== null && (before.source === null || before.source.where !== said.source.where || !isAlike(before.source.words, said.source.words)));

/** After a reader's answer, or none (`null`). */
export function afterLook(c: RequirementCourse, look: Look | null, o: CourseOptions): RequirementCourse {
  const cases = { ...c.cases };
  for (const id of casesWith(c, 'look')) {
    const said = look?.get(id);
    if (!said) continue;
    const before = cases[id]!;
    // one agent alone does not talk away what the words bring up: another reader has to see it so too, or else the writer
    const isDoubt = said.is === 'not_needed' && !said.isProven && o.isLikely(id) && before.said === '' && c.rounds + 1 < DEPTH_ROUNDS;
    if (said.is === 'not_needed') cases[id] = { ...before, is: isDoubt ? 'gap' : 'not_needed', at: null, why: said.why, source: null, doubt: isDoubt, first: null };
    // the writer gave a reason, and the reader has nothing against it but what it said before
    else if (said.is === 'missing' && before.said !== '' && !saysMore(said, before)) cases[id] = before.claim ? { ...before, is: 'answered', at: before.claim, why: '' } : { ...before, is: 'not_needed', at: null, why: before.said };
    else if (said.is === 'missing') cases[id] = { ...before, is: 'gap', at: null, why: said.why, source: said.source, doubt: false, first: said.first ?? null };
    else cases[id] = { ...before, first: null, is: said.is === 'answered' ? 'answered' : 'question', at: { where: said.where, words: said.words }, why: '' };
  }
  let next: RequirementCourse = { ...c, cases };
  if (casesWith(next, 'look').length > 0) {
    // what the answer leaves out is asked once more
    if (c.tries + 1 < DEPTH_TRIES) return { ...next, tries: c.tries + 1 };
    next = { ...next, cases: Object.fromEntries(Object.entries(next.cases).map(([id, one]) => [id, one.is === 'look' ? { ...one, is: 'not_looked' as const } : one])) };
  }
  next = { ...next, tries: 0, rounds: c.rounds + 1 };
  if (!hasGaps(next)) return { ...next, step: 'done' };
  return next.rounds >= DEPTH_ROUNDS ? leaveToPeople(next, o.askOf) : { ...next, step: 'fill' };
}

/** What a reader found beside the cases. Every finding goes to the writer, but a rule that the sources have twice: that is for whoever looks after them. */
export function withFindings(c: RequirementCourse, found: readonly LookedFinding[]): RequirementCourse {
  const fresh = found.filter((f) => !c.findings.some((known) => isSameFinding(known, f)));
  if (fresh.length === 0) return c;
  const isOver = c.rounds >= DEPTH_ROUNDS;
  const isOfSources = (f: LookedFinding) => f.kind === 'twice' && SOURCE_KEY.test(f.where);
  const findings = [...c.findings, ...fresh.map((f): FindingCourse => ({ ...f, is: isOver || isOfSources(f) ? 'told' : 'gap', said: '', offer: null, question: null }))];
  return { ...c, findings, step: c.step === 'done' && findings.some((f) => f.is === 'gap') ? 'fill' : c.step };
}

/** What a writer said of one requirement: by the case, and by the finding's place in the list. */
export interface RequirementFill {
  cases: ReadonlyMap<string, FillOf>;
  findings: ReadonlyMap<number, FillOf>;
}
export interface FillOf {
  filled: Filled;
  /** The gap that the answer was given for, so that one question is asked once. */
  key: string;
}

/**
 * After a writer's answer, or none (`null`). `mayChange`: the criteria are the agent's own words, so a change is made; else it is
 * offered to a person.
 */
export function afterFill(c: RequirementCourse, fill: RequirementFill | null, o: CourseOptions & { mayChange: (where: string) => boolean }): RequirementCourse {
  const cases = { ...c.cases };
  const asked = (f: FillOf & { filled: { do: 'question' } }): AskedQuestion => ({ ...f.filled.question, key: f.key, reasons: null });
  for (const id of casesWith(c, 'gap')) {
    const said = fill?.cases.get(id);
    if (!said) continue;
    const { first = null, ...before } = cases[id]!;
    const { filled } = said;
    if (filled.do === 'criteria') cases[id] = { ...before, is: 'look', wrote: filled.criteria.map((w) => w.text), said: '', claim: null, doubt: false };
    // two of three say that nothing is open: nobody is asked a fourth time
    else if (filled.do === 'not_needed') cases[id] = before.doubt || first ? { ...before, is: 'not_needed', why: (before.doubt && before.why) || filled.why, said: filled.why, doubt: false } : { ...before, is: 'look', said: filled.why, claim: null, wrote: [] };
    // one agent says so, with words that stand there: the reader has the last word, but where it had only found the case not needed
    else if (filled.do === 'answered') cases[id] = before.doubt || first ? { ...before, is: 'answered', at: { where: filled.where, words: filled.words }, why: '', doubt: false } : { ...before, is: 'look', said: `"${cut(filled.words, DEPTH_CHARS.why - 2)}"`, claim: { where: filled.where, words: filled.words }, wrote: [] };
    // whoever has the answer to the question that stands there answers this too
    else if (filled.do === 'asked') cases[id] = { ...before, is: 'question', at: { where: filled.where, words: filled.words }, why: '', doubt: false };
    else if (filled.do === 'question') cases[id] = { ...before, is: 'question', question: asked({ ...said, filled }) };
  }
  const changed = new Set<string>();
  const findings = c.findings.map((f, i): FindingCourse => {
    const said = f.is === 'gap' ? fill?.findings.get(i) : undefined;
    if (!said) return f;
    const { filled } = said;
    // somebody will read the other value in its source: people hear of it, whatever the page says now, unless one of them decided it
    const isTold = f.kind === 'sources_differ' && !(filled.do === 'change' && filled.isDecided);
    switch (filled.do) {
      case 'criteria':
        return { ...f, is: isTold ? 'told' : 'changed' };
      case 'question':
        return { ...f, is: 'question', question: asked({ ...said, filled }) };
      case 'change':
      case 'remove': {
        const offer = { where: filled.where, text: filled.do === 'change' ? filled.text : null };
        if (!o.mayChange(filled.where)) return { ...f, is: 'told', offer };
        changed.add(filled.where);
        return { ...f, is: isTold ? 'told' : 'changed', offer };
      }
      case 'nothing':
        return { ...f, is: isTold ? 'told' : 'none', said: filled.why };
      case 'decided':
        return { ...f, is: 'none', said: `"${cut(filled.words, DEPTH_CHARS.why - 2)}"` };
      // the page says it, or asks somebody already
      case 'answered':
      case 'asked':
        return { ...f, is: isTold ? 'told' : 'none', said: `"${cut(filled.words, DEPTH_CHARS.why - 2)}"` };
      default:
        return f;
    }
  });
  // an answer that rested on words that are others now is looked for again
  for (const id of casesWith({ ...c, cases }, 'answered')) if (changed.has(cases[id]!.at?.where ?? '')) cases[id] = { ...cases[id]!, is: 'look', at: null };
  const next: RequirementCourse = { ...c, cases, findings };
  if (hasGaps(next)) {
    if (c.tries + 1 < DEPTH_TRIES) return { ...next, tries: c.tries + 1 };
    // what the writer wrote for the others is read all the same
    const left = leaveToPeople(next, o.askOf);
    return casesWith(left, 'look').length > 0 ? { ...left, step: 'look' } : left;
  }
  return { ...next, tries: 0, step: casesWith(next, 'look').length > 0 ? 'look' : 'done' };
}

/** A check that ends early (stopped, no budget, an error): what nobody looked at is said to be so, and what is missing stays missing. */
export function endedEarly(c: RequirementCourse): RequirementCourse {
  return { ...c, step: 'done', tries: 0, cases: Object.fromEntries(Object.entries(c.cases).map(([id, one]) => [id, one.is === 'look' ? { ...one, is: 'not_looked' as const } : one.is === 'gap' ? (asTheySaid(one) ?? one) : one])), findings: c.findings.map((f) => (f.is === 'gap' ? { ...f, is: 'told' as const } : f)) };
}

/** What the line of an answer says. */
export interface DepthCounts {
  requirements: number;
  /** Cases by how they ended, those of a check at work too. */
  answered: number;
  asked: number;
  notNeeded: number;
  missing: number;
  notLooked: number;
  /** Findings that changed the page, and those that wait for a person. */
  changed: number;
  told: number;
}

export function countsOfCourses(courses: Iterable<RequirementCourse>): DepthCounts {
  const n: DepthCounts = { requirements: 0, answered: 0, asked: 0, notNeeded: 0, missing: 0, notLooked: 0, changed: 0, told: 0 };
  for (const c of courses) {
    n.requirements++;
    for (const { is } of Object.values(c.cases)) {
      if (is === 'answered') n.answered++;
      else if (is === 'question') n.asked++;
      else if (is === 'not_needed') n.notNeeded++;
      else if (is === 'gap') n.missing++;
      else n.notLooked++;
    }
    for (const { is } of c.findings) {
      if (is === 'changed') n.changed++;
      else if (is === 'told' || is === 'question') n.told++;
    }
  }
  return n;
}
