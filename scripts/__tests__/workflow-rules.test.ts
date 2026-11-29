/**
 * FND-02: every workflow sets top-level permissions and job timeouts, never uses
 * pull_request_target, never runs pull-request jobs on self-hosted runners, pins
 * third-party actions to a commit SHA, and a workflow_run workflow never checks
 * out the triggering run's code (scripts/ci/workflow-rules.ts, docs/ci.md).
 */
import { describe, expect, it } from 'bun:test'
import yaml from 'js-yaml'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { checkWorkflow, checkWorkflows, loadWorkflows, pinProblem, runnerLabelsOf, triggersOf, type WorkflowProblem } from '../ci/workflow-rules'

const ROOT = resolve(import.meta.dir, '..', '..')
const FIXTURES = join(import.meta.dir, 'fixtures', 'workflow-rules')

function fixture(name: string): WorkflowProblem[] {
  return checkWorkflows(loadWorkflows(FIXTURES, ROOT).filter(f => f.path.endsWith(`/${name}`)))
}

const at = (problems: WorkflowProblem[]) => problems.map(p => ({ file: p.file.split('/').pop(), job: p.job, rule: p.rule }))

describe('the real workflows', () => {
  const workflows = loadWorkflows(join(ROOT, '.github', 'workflows'), ROOT)

  it('are all found', () => {
    const names = workflows.map(w => w.path)
    for (const name of ['validate.yml', 'test.yml', 'release.yml', 'validate-server.yml', 'main-health.yml']) {
      expect(names).toContain(`.github/workflows/${name}`)
    }
  })

  it('follow every rule', () => {
    expect(checkWorkflows(workflows).map(p => `${p.file} ${p.job ?? ''} ${p.message}`)).toEqual([])
  })

  it('validate.yml, test.yml and validate-server.yml start with permissions: contents: read', () => {
    for (const name of ['validate.yml', 'test.yml', 'validate-server.yml']) {
      const text = readFileSync(join(ROOT, '.github', 'workflows', name), 'utf-8')
      const parsed = yaml.load(text) as Record<string, unknown>
      expect(parsed.permissions).toEqual({ contents: 'read' })
      // The first top-level key after name and on is permissions
      const keys = Object.keys(parsed)
      expect(keys.indexOf('permissions')).toBeLessThan(keys.indexOf('jobs'))
    }
  })
})

describe('fixtures, one per rule', () => {
  it('a workflow that follows every rule has no problems', () => {
    expect(fixture('ok.yml')).toEqual([])
  })

  it('no top-level permissions is reported with the file', () => {
    expect(at(fixture('no-permissions.yml'))).toEqual([{ file: 'no-permissions.yml', job: undefined, rule: 'top-level-permissions' }])
    expect(fixture('no-permissions.yml')[0]!.file).toBe('scripts/__tests__/fixtures/workflow-rules/no-permissions.yml')
  })

  it('a job without timeout-minutes is reported with the file and job name', () => {
    expect(at(fixture('job-without-timeout.yml'))).toEqual([{ file: 'job-without-timeout.yml', job: 'slow', rule: 'job-timeout' }])
  })

  it('a pull_request_target trigger is reported', () => {
    expect(at(fixture('pull-request-target.yml'))).toEqual([{ file: 'pull-request-target.yml', job: undefined, rule: 'no-pull-request-target' }])
  })

  it('a pull_request job on a self-hosted runner (through its matrix) is reported with the job name', () => {
    const problems = fixture('self-hosted-pull-request.yml')
    expect(at(problems)).toEqual([{ file: 'self-hosted-pull-request.yml', job: 'sign', rule: 'no-self-hosted-on-pull-request' }])
    expect(problems[0]!.message).toContain('self-hosted')
  })

  it('an unpinned third-party action and a pin without its version are reported; actions/* is not', () => {
    const problems = fixture('unpinned-action.yml')
    expect(at(problems)).toEqual([
      { file: 'unpinned-action.yml', job: 'setup', rule: 'pinned-third-party-action' },
      { file: 'unpinned-action.yml', job: 'setup', rule: 'pinned-third-party-action' },
    ])
    expect(problems[0]!.message).toContain('astral-sh/setup-uv@v5 is not pinned')
    expect(problems[1]!.message).toContain('without its version')
  })

  it('a workflow_run job that checks out the triggering commit is reported', () => {
    expect(at(fixture('workflow-run-checkout.yml'))).toEqual([{ file: 'workflow-run-checkout.yml', job: 'report', rule: 'workflow-run-checkout' }])
  })
})

describe('corner cases', () => {
  const check = (text: string) => checkWorkflow({ path: 'x.yml', text })

  it('reports a file that is not valid YAML or not a map instead of throwing', () => {
    expect(check('on: [push\njobs: {').map(p => p.rule)).toEqual(['parse'])
    expect(check('- just\n- a list\n').map(p => p.rule)).toEqual(['parse'])
    expect(check('').map(p => p.rule)).toEqual(['parse'])
  })

  it('reads on: as a string, a list and a map', () => {
    expect([...triggersOf(yaml.load('on: push') as never)]).toEqual(['push'])
    expect([...triggersOf(yaml.load('on: [push, pull_request]') as never)]).toEqual(['push', 'pull_request'])
    expect([...triggersOf(yaml.load('on:\n  workflow_dispatch:\n  pull_request_target:\n') as never)]).toEqual(['workflow_dispatch', 'pull_request_target'])
  })

  it('finds self-hosted in a label list, a labels map and a matrix value', () => {
    expect(runnerLabelsOf({ 'runs-on': ['self-hosted', 'linux'] })).toEqual(['self-hosted', 'linux'])
    expect(runnerLabelsOf({ 'runs-on': { group: 'signers', labels: ['self-hosted'] } })).toEqual(['self-hosted'])
    expect(runnerLabelsOf({ 'runs-on': '${{ matrix.os }}', strategy: { matrix: { os: ['ubuntu-latest', 'self-hosted'] } } })).toEqual(['ubuntu-latest', 'self-hosted'])
    // An expression the matrix does not define is kept as written
    expect(runnerLabelsOf({ 'runs-on': '${{ inputs.runner }}' })).toEqual(['${{ inputs.runner }}'])
  })

  it('a self-hosted job in a workflow without pull requests is allowed', () => {
    const text = 'on: [push]\npermissions: {}\njobs:\n  a:\n    runs-on: [self-hosted]\n    timeout-minutes: 5\n    steps: [{ run: echo }]\n'
    expect(check(text)).toEqual([])
  })

  it('a job calling a reusable workflow needs no timeout-minutes, but its uses is pin-checked', () => {
    const text = 'on: push\npermissions: {}\njobs:\n  a:\n    uses: someone/workflows/.github/workflows/x.yml@main\n'
    expect(check(text).map(p => p.rule)).toEqual(['pinned-third-party-action'])
  })

  it('pins: local, docker and first-party are fine; a short SHA or a branch is not', () => {
    expect(pinProblem('./.github/actions/x', '')).toBeUndefined()
    expect(pinProblem('docker://alpine:3', '')).toBeUndefined()
    expect(pinProblem('actions/cache@v4', '')).toBeUndefined()
    expect(pinProblem('github/codeql-action/init@v3', '')).toBeUndefined()
    expect(pinProblem('oven-sh/setup-bun@0c5077e', '')).toContain('not pinned')
    expect(pinProblem('oven-sh/setup-bun@main', '')).toContain('not pinned')
    expect(pinProblem('oven-sh/setup-bun', '')).toContain('not pinned')
    const sha = '0c5077e51419868618aeaa5fe8019c62421857d6'
    expect(pinProblem(`oven-sh/setup-bun@${sha}`, `      - uses: oven-sh/setup-bun@${sha} # v2.2.0`)).toBeUndefined()
    expect(pinProblem(`oven-sh/setup-bun@${sha}`, `      - uses: "oven-sh/setup-bun@${sha}"   #   2.2.0`)).toBeUndefined()
    expect(pinProblem(`oven-sh/setup-bun@${sha}`, `      - uses: oven-sh/setup-bun@${sha} # latest`)).toContain('without its version')
  })

  it('a workflow_run checkout of the default branch is allowed', () => {
    const text = [
      'on:\n  workflow_run:\n    workflows: [Tests]\n    types: [completed]',
      'permissions: { issues: write }',
      'jobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:',
      '      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.workflow_sha }}',
    ].join('\n')
    expect(check(text)).toEqual([])
  })
})
