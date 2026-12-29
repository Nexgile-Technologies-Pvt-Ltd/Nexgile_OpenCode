/**
 * A password that a test case says ("The admin password is …") stays in the case: the test agent quoted one in its comment, only to say that
 * it had not used it. What the agent records and files is compared with the case as the run keeps it, whatever the value looks like.
 */
import { passwordsSaidIn } from '@nexgile/shared/artifacts/secret-check'
import type { ExecutionRow } from './run-store.ts'

export function repeatsSecretOfCase(row: Pick<ExecutionRow, 'caseTitle' | 'casePreconditions' | 'caseSteps'>, texts: ReadonlyArray<string | undefined>): boolean {
  const said = passwordsSaidIn([row.caseTitle, row.casePreconditions, ...row.caseSteps.flatMap((step) => [step.action, step.expected])].join('\n'))
  return said.some((value) => texts.some((text) => text?.includes(value)))
}
