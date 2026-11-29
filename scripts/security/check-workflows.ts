/**
 * The `workflows` job of .github/workflows/security.yml (OPS-05 step 2): the workflow rules of
 * scripts/ci/workflow-rules.ts (FND-02) as a security check. Every `uses:` pinned to a full commit SHA (a
 * local `./` action excepted) and every `docker://` image to its digest, a top-level `permissions:` block in
 * every workflow, no `pull_request_target`, a timeout on every job, no self-hosted runner for pull requests,
 * and no `workflow_run` job that checks out the triggering run's code.
 *
 *   bun scripts/security/check-workflows.ts [--findings <findings.json>]
 *
 * Prints each problem and exits 1 when there is one. Tests: scripts/__tests__/workflow-rules.test.ts (one
 * fixture per rule) and scripts/security/__tests__/check-workflows.test.ts.
 */

import { join, resolve } from 'path'
import { checkWorkflows, formatProblem, loadWorkflows, type WorkflowProblem } from '../ci/workflow-rules'
import { appendSummary, type Finding, summarise, writeFindings } from './findings'

export function toFindings(problems: WorkflowProblem[]): Finding[] {
  return problems.map(p => ({ job: 'workflows', rule: p.rule, file: p.job ? `${p.file} (job ${p.job})` : p.file }))
}

export function checkRepository(root: string): WorkflowProblem[] {
  return checkWorkflows(loadWorkflows(join(root, '.github', 'workflows'), root))
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--findings')
  const findingsPath = at >= 0 ? args[at + 1] : undefined
  const problems = checkRepository(resolve(import.meta.dir, '..', '..'))
  for (const problem of problems) console.error(`::error file=${problem.file}::${formatProblem(problem)}`)
  const findings = toFindings(problems)
  if (findingsPath) writeFindings(findingsPath, findings)
  appendSummary(summarise('workflows', findings))
  if (problems.length > 0) process.exit(1)
  console.log('Workflow rules: no problems.')
}
