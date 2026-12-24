/**
 * IMP-10 for the agent jobs that write rules down from code (second-look.ts, feature-recheck.ts): a weakness they come
 * across goes into `weaknesses` of the answer, which the platform hands to the project's security contacts, and into no
 * rule, because the whole project reads the rules. These jobs have no tool to report with, so the answer carries it.
 *
 * Pure strings and reading; what a finding may hold is checked where it is kept (platform-api, specs/job-weaknesses.ts).
 */

/** What an answer keeps of them. */
export const JOB_WEAKNESSES_MAX = 10;

/** The part of the prompt that says so. `names`: the parts of the answer that the project reads. */
export const weaknessPrompt = (names: string): readonly string[] => [
  '## Security weaknesses',
  '',
  `Everyone on the project reads ${names}, and they may leave the product. When the code lets somebody do harm (they can see or change what is not theirs, nobody is asked who they are where only some people should do it, input reaches a query, a command or a page unchecked, a secret stands in the code), put that into \`weaknesses\` of your answer, once for each weakness, with its places in the code. Only the project's security contacts see it there.`,
  `- Never describe a weakness, hint at it or say where it is in ${names}. Write there what the code is for and leave out what is missing: no "without a check", no "needs no login", no "anyone can".`,
  '- An odd rule, a bug or a missing feature is no weakness unless somebody could misuse it. Name what the code shows, not a guess, and never copy a password or a key. When there is none, leave the list empty.',
];

/** How the answer's JSON names them. */
export const WEAKNESS_SHAPE =
  '"weaknesses": [{"title": "<what it is, in one line>", "description": "<what somebody could do with it, what is missing, and how to put it right>", "kind": "access_check" | "authentication" | "injection" | "cross_site" | "input_check" | "secret_in_code" | "data_exposure" | "file_access" | "cryptography" | "other", "severity": "critical" | "high" | "medium" | "low", "code": [{"path": "<file, from the root of the repository>", "from": <first line>, "to": <last line>, "place": "<the function there>"}]}]';

export interface JobWeakness {
  title: string;
  description: string;
  /** As the answer has them: not checked. */
  kind: string;
  severity: string;
  code: Array<{ path: string; from: number | null; to: number | null; place: string | null }>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : []);
const line = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 1 ? (v as number) : null);

/** The weaknesses of an answer's JSON object; one without a title or a place in the code is none. */
export function weaknessesOf(answer: { weaknesses?: unknown }): JobWeakness[] {
  return list(answer.weaknesses)
    .map((w): JobWeakness => ({
      title: str(w.title),
      description: str(w.description),
      kind: str(w.kind),
      severity: str(w.severity),
      code: list(w.code).flatMap((c) => (str(c.path) ? [{ path: str(c.path), from: line(c.from), to: line(c.to), place: str(c.place) || null }] : [])),
    }))
    .filter((w) => w.title !== '' && w.code.length > 0)
    .slice(0, JOB_WEAKNESSES_MAX);
}
