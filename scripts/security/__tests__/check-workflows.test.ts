/**
 * scripts/security/check-workflows.ts (OPS-05 step 2, the `workflows` job): the four cases the issue names,
 * plus the real workflows. The rules themselves have one fixture each in scripts/__tests__/workflow-rules.test.ts.
 */
import { describe, expect, it } from 'bun:test'
import { resolve } from 'path'
import { checkWorkflow } from '../../ci/workflow-rules'
import { checkRepository, toFindings } from '../check-workflows'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const SHA = '11d5960a326750d5838078e36cf38b85af677262'

function workflow(lines: { on?: string; permissions?: boolean; uses: string }): string {
  return [
    `on: ${lines.on ?? '[pull_request]'}`,
    ...(lines.permissions === false ? [] : ['permissions:', '  contents: read']),
    'jobs:',
    '  scan:',
    '    runs-on: ubuntu-24.04',
    '    timeout-minutes: 5',
    '    steps:',
    `      - uses: ${lines.uses}`,
  ].join('\n')
}

const rules = (text: string) => checkWorkflow({ path: '.github/workflows/x.yml', text }).map(p => p.rule)

describe('check-workflows', () => {
  it('the repository workflows, security.yml included, have no problems', () => {
    expect(checkRepository(ROOT)).toEqual([])
  })

  it('a SHA reference with its version passes', () => {
    expect(rules(workflow({ uses: `actions/checkout@${SHA} # v4.4.0` }))).toEqual([])
  })

  it('a tag reference fails, for a GitHub action too', () => {
    expect(rules(workflow({ uses: 'actions/checkout@v4' }))).toEqual(['pinned-action'])
    expect(rules(workflow({ uses: 'gitleaks/gitleaks-action@v2' }))).toEqual(['pinned-action'])
  })

  it('a missing permissions block fails', () => {
    expect(rules(workflow({ permissions: false, uses: `actions/checkout@${SHA} # v4.4.0` }))).toEqual(['top-level-permissions'])
  })

  it('pull_request_target fails', () => {
    expect(rules(workflow({ on: '[pull_request_target]', uses: `actions/checkout@${SHA} # v4.4.0` }))).toEqual(['no-pull-request-target'])
  })

  it('problems become findings with the job in the file column', () => {
    const problems = checkWorkflow({ path: '.github/workflows/x.yml', text: workflow({ uses: 'actions/checkout@v4' }) })
    expect(toFindings(problems)).toEqual([{ job: 'workflows', rule: 'pinned-action', file: '.github/workflows/x.yml (job scan)' }])
  })
})
