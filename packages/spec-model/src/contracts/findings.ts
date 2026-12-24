/**
 * The problems of a spec's API contracts (`check.ts`) as findings of the Checks tab (DSI-1), so a contract's errors
 * stand beside those of the spec's Markdown documents, each at its line. Browser-safe; the caller runs `checkContract`
 * (the web app in a worker, platform-api in a thread) and hands its result over.
 */
import type { SpecCheckFinding } from '../checks.ts';
import type { ContractProblem } from './source.ts';

/** The code of the finding that says a contract's checks were stopped for taking too long. */
export const CONTRACT_NOT_CHECKED = 'CONTRACT_NOT_CHECKED';
/** The code of the finding that says a contract was not checked because it reaches too many other contracts. */
export const CONTRACT_TOO_MANY_FILES = 'CONTRACT_TOO_MANY_FILES';

/** The rules of the standard that have a sentence of their own: a keyword of a JSON schema says nothing to who writes an API. */
const STANDARD_WORDS = {
  minProperties: 'EMPTY',
  minItems: 'EMPTY',
  minLength: 'EMPTY',
  maxProperties: 'TOO_MANY',
  maxItems: 'TOO_MANY',
  uniqueItems: 'TWICE',
  minimum: 'NUMBER',
  maximum: 'NUMBER',
  exclusiveMinimum: 'NUMBER',
  exclusiveMaximum: 'NUMBER',
  multipleOf: 'NUMBER',
} as const;

/** The web app's words of a problem (`specs.contracts.problems.*`): its code, with one of its own where a code has two sentences. */
function wordsOf({ code, values }: ContractProblem): string {
  if (code === 'CONTRACT_REQUIRED' && values.oneOf) return `${code}_ONE_OF`;
  if (code === 'CONTRACT_PATTERN' && values.path) return `${code}_PATH`;
  if (code === 'CONTRACT_PATH_PARAMETER' && values.declared) return `${code}_UNUSED`;
  if (code === 'CONTRACT_STANDARD' && typeof values.rule === 'string' && Object.hasOwn(STANDARD_WORDS, values.rule)) return `${code}_${STANDARD_WORDS[values.rule as keyof typeof STANDARD_WORDS]}`;
  return code;
}

/** `problems` of the contract `name`, as findings in its order. */
export function contractFindings(name: string, problems: readonly ContractProblem[]): SpecCheckFinding[] {
  return problems.map((problem) => ({
    code: problem.code,
    source: 'contract',
    severity: problem.severity,
    file: 'contract',
    document: name,
    line: problem.line,
    message: problem.message,
    messageKey: `specs.contracts.problems.${wordsOf(problem)}`,
    values: problem.values,
    ...(problem.column === undefined ? {} : { column: problem.column }),
    ...(problem.length === undefined ? {} : { length: problem.length }),
  }));
}

/** The finding of a contract whose checks were stopped or failed, or that reaches more files than are read (`why`): nothing is said about the file itself. */
export function contractNotChecked(name: string, why: 'time' | 'files' = 'time'): SpecCheckFinding {
  const code = why === 'files' ? CONTRACT_TOO_MANY_FILES : CONTRACT_NOT_CHECKED;
  return {
    code,
    source: 'contract',
    severity: 'warning',
    file: 'contract',
    document: name,
    line: 1,
    message: why === 'files' ? 'This contract was not checked: with the contracts it refers to, it is too much to read at once.' : 'This contract was not checked: checking it took too long.',
    messageKey: `specs.contracts.problems.${code}`,
  };
}
