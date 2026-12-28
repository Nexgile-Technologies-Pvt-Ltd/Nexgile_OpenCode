/**
 * CWK-2: the box in an item, the page of a run and Ask for a change, rendered with the real English strings (`react-dom/server`): the same
 * parts as in the pictures of the task, who sees what, what each end says, and what a screen reader is told.
 */
import { describe, expect, test } from 'bun:test'
import type { CloudRun, SpecsAction } from '@nexgile/platform-client'
import { ALLOWED, en, project, render, textOf } from '../../../__tests__/fixtures'
import { ME, OTHER, workItem } from '../../__tests__/fixtures'
import { changeProblem } from '../../cloud-run-model'
import { CloudRunBox, type CloudRunBoxProps } from '../CloudRunBox'
import { RunOnPage } from '../CloudRunPage'
import { AT_TESTS, before, cloudRun, FINISHED, finishedRun, notSetUp, NOW, PR_URL, RUN_ID, step } from './fixtures'

const noop = () => {}
const text = (html: string) => textOf(html).replace(/\s+/g, ' ')

const box = (runs: CloudRun | readonly CloudRun[], more: Partial<CloudRunBoxProps> = {}) =>
  render(<CloudRunBox orgSlug="acme-dev" projectKey="SHOP" itemKey="SHOP-2" runs={Array.isArray(runs) ? runs : [runs as CloudRun]} me={ME} allowed={ALLOWED.editor} pullRequest={null} now={NOW} onStop={noop} {...more} />)

const page = (run: CloudRun, more: { me?: string; allowed?: readonly SpecsAction[]; links?: unknown[]; isStopping?: boolean } = {}) =>
  render(
    <RunOnPage
      org={{ orgId: 'o', slug: 'acme-dev', name: 'Acme' } as never}
      project={{ ...project(), key: 'SHOP', allowed: [...(more.allowed ?? ALLOWED.editor)] }}
      itemKey="SHOP-2"
      item={workItem({ key: 'SHOP-2', title: 'Keep the basket for thirty days', ...(more.links ? { links: more.links as never } : {}) })}
      run={run}
      now={NOW}
      me={more.me ?? ME}
      isStopping={more.isStopping ?? false}
      onStop={noop}
      onAsk={async () => {}}
    />,
  )

describe('the box in the item', () => {
  test('the parts of the picture, in its order', () => {
    const said = text(box(cloudRun()))
    const parts = ['Cowork builds this', '18 minutes, $1.40 of $5', 'Plan', 'Build', 'Tests', 'Pull request', 'Now: 14 of 22 tests pass', 'Watch', 'Stop']
    const places = parts.map((part) => said.indexOf(part))
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(places).not.toContain(-1)
  })
  test('the bars have words, and the steps that do not exist here are not among them', () => {
    const html = box(cloudRun())
    expect([...html.matchAll(/data-run-bar="(\w+)" data-state="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['plan done', 'build done', 'tests running', 'pull_request waits'])
    expect(html).toContain('<span class="sr-only">Step 3 of 4, Tests, running</span>')
    expect(html.match(/aria-current="step"/g)).toHaveLength(1)
    // what is read aloud by itself has no number that changes every few seconds
    expect(/data-run-aloud="">([^<]*)</.exec(html)?.[1]).toBe('Cowork builds this. Step 3 of 4, Tests, running')
  })
  test('Watch goes to the page of the run', () => {
    expect(box(cloudRun())).toContain(`href="/o/acme-dev/specs/SHOP/items/SHOP-2/runs/${RUN_ID}"`)
  })
  test('Stop is for the person who asked and for an Admin; a Viewer watches; no money for who may not see it', () => {
    expect(box(cloudRun())).toContain('data-run-stop')
    expect(box(cloudRun(), { me: OTHER })).not.toContain('data-run-stop')
    expect(box(cloudRun(), { me: OTHER, allowed: ALLOWED.admin })).toContain('data-run-stop')
    const viewer = box(cloudRun({ seesCosts: false, spentUsd: null, mayOpen: false }), { me: OTHER, allowed: ALLOWED.viewer })
    expect(viewer).not.toContain('data-run-stop')
    expect(viewer).toContain('data-run-watch')
    expect(viewer).not.toContain('$')
  })
  test('while Stop is on its way it cannot be pressed again', () => {
    const html = box(cloudRun(), { isStopping: true })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-run-stop=""/)
    expect(text(html)).toContain('Stopping…')
  })
  test('a run that waits says for what, one that asks shows the way to its thread', () => {
    const waiting = cloudRun({ status: 'queued', threadState: null, waitsFor: ['SHOP-1'], steps: AT_TESTS.map((s) => (s.reason ? s : step(s.step, 'waits'))) })
    expect(text(box(waiting))).toContain('Cowork will build this')
    expect(text(box(waiting))).toContain('It starts by itself when SHOP-1 is done')
    const asks = box(cloudRun({ status: 'needs_you' }))
    expect(text(asks)).toContain('Cowork needs you')
    expect(asks).toContain('data-run-open-thread')
    // whose workspace it is not reads the state, without a link that would not open
    expect(box(cloudRun({ status: 'needs_you', mayOpen: false }))).not.toContain('data-run-open-thread')
  })
  test('each end says what happened', () => {
    expect(text(box(finishedRun()))).toContain('Cowork built this')
    expect(text(box(finishedRun()))).toContain('See what was done')
    expect(text(box(cloudRun({ status: 'stopped', errorCode: 'stopped_by_person', steps: AT_TESTS.map((s) => (s.state === 'running' ? { ...s, state: 'stopped' as const, activeSince: null } : s)) })))).toContain('Cowork was stopped')
    const failed = box(cloudRun({ status: 'failed', errorCode: 'budget_reached' }))
    expect(text(failed)).toContain('Cowork could not go on')
    expect(text(failed)).toContain(en('specs.cloudRun.errors.budgetReached'))
    const refused = box(cloudRun({ status: 'refused', errorCode: 'folder_not_trusted', steps: [step('plan', 'waits')] }))
    expect(refused).toContain('data-run-trust')
  })
  test('a run that came to its end with tests that fail says so, and has no tick', () => {
    const steps = [step('plan', 'done'), step('build', 'done'), step('tests', 'failed', { reason: 'tests_failed', numbers: { failed: 2, total: 22, passed: 20 } }), step('pull_request', 'done')]
    const html = box(finishedRun({ steps }))
    expect(text(html)).toContain('Tests: 2 of 22 tests failed.')
    expect(html).toContain('data-trouble')
    expect(html).not.toContain('lucide-circle-check')
    expect(box(finishedRun())).toContain('lucide-circle-check')
    expect(box(finishedRun())).not.toContain('data-trouble')
    // while it is at work the step can still come right
    expect(box(cloudRun({ steps }))).not.toContain('data-trouble')
  })
  test('the runs before it are links to their pages, also those without steps', () => {
    const old = cloudRun({ id: '00000000-0000-4000-8000-00000000cc02', steps: [], status: 'failed', errorCode: 'thread_failed' })
    const html = box([cloudRun(), old])
    expect(html).toContain('/items/SHOP-2/runs/00000000-0000-4000-8000-00000000cc02')
    expect(text(html)).toContain('Earlier runs (1)')
  })
  test('the run of a whole story names its items', () => {
    const html = box(cloudRun({ story: { id: '00000000-0000-4000-8000-00000000ee01', title: 'Basket' } as never, itemKeys: ['SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6'] }))
    expect(text(html)).toContain('5 tasks: SHOP-2')
    expect(html).toContain('/items/SHOP-6"')
  })
})

describe('the page of a run', () => {
  test('the parts of the picture, in its order', () => {
    const said = text(page(finishedRun()))
    const parts = [
      'SHOP-2', 'started by Olivia Owner', 'Keep the basket for thirty days', 'Ready for you', 'Ask for a change', 'Read pull request 219', 'What the agents did', '31 minutes, $2.90 of $5',
      '2 agents read first', '4 min', 'The requirement, the design, 1 meeting, 38 files of code', 'Builder', '21 min', '6 files changed, 212 lines, on a branch of its own',
      'Tests 6 min', '22 of 22 pass, 5 of them new', 'Pull request', 'Only a person merges. Nothing here sets the item to Done.',
    ]
    let from = 0
    for (const part of parts) {
      const at = said.indexOf(part, from)
      expect({ part, isThere: at >= 0 }).toEqual({ part, isThere: true })
      from = at + part.length
    }
  })
  test('one main heading, and the item is one press away', () => {
    const html = page(finishedRun())
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/items/SHOP-2"')
    expect(html).toContain(`href="${PR_URL}" target="_blank" rel="noopener noreferrer"`)
  })
  test('each state stands there in words, not only as a symbol', () => {
    const steps = [step('plan', 'not_possible', { reason: 'no_plan' }), step('build', 'done', { numbers: { files: 2 } }), step('tests', 'failed', { reason: 'tests_failed', numbers: { failed: 2, total: 22, passed: 20 } }), step('try', 'not_possible', { summary: 'The application could not be started: no start command.' }), step('pull_request', 'waits')]
    const html = page(finishedRun({ steps }))
    for (const word of ['not possible', 'done', 'failed', 'not begun']) expect(html).toContain(`<span class="sr-only">${word}</span>`)
    expect(text(html)).toContain('2 of 22 tests failed.')
    expect(text(html)).toContain('The application could not be started: no start command.')
    expect(html).not.toContain('data-run-step="check"')
  })
  test('a second round stands open with the words that were asked, the first is folded', () => {
    const run = cloudRun({
      round: 2,
      steps: [...FINISHED, step('build', 'running', { round: 2, activeSince: before(1) }), notSetUp('check', 2), step('tests', 'waits', { round: 2 }), notSetUp('try', 2), step('pull_request', 'waits', { round: 2 })],
      changes: [{ round: 2, text: 'Keep it for <sixty> days\ninstead', askedBy: ME, askedByName: 'Eddie Editor', at: before(3) }],
    })
    const html = page(run)
    expect(text(html)).toContain('Round 2: Eddie Editor asked for a change')
    expect(html).toContain('Keep it for &lt;sixty&gt; days\ninstead</blockquote>')
    expect(html.indexOf('data-run-round="2"')).toBeLessThan(html.indexOf('data-run-round-before="1"'))
    expect([...html.matchAll(/data-run-step="(\w+)"/g)].map((m) => m[1])).toEqual(['build', 'tests', 'pull_request', 'plan', 'build', 'tests', 'pull_request'])
    // a run that works is not ready, and takes no change now
    expect(html).not.toContain('data-run-ask-change')
    expect(text(html)).toContain('What the agents do')
  })
  test('Ask for a change is there when the platform says so; a Viewer reads, without costs', () => {
    expect(page(finishedRun())).toContain('data-run-ask-change')
    const viewer = page(finishedRun({ mayAskForChange: false, seesCosts: false, spentUsd: null, mayOpen: false }), { me: OTHER, allowed: ALLOWED.viewer })
    expect(viewer).not.toContain('data-run-ask-change')
    expect(viewer).not.toContain('data-run-stop')
    expect(viewer).not.toContain('$')
    expect(text(viewer)).toContain('What is left: read the pull request, and merge it if it is right.')
  })
  test('a merged pull request is not ready for anybody', () => {
    const html = page(finishedRun({ mayAskForChange: false }), { links: [{ id: 'x', kind: 'pull_request', ref: { url: PR_URL, state: 'merged' } }] })
    expect(text(html)).not.toContain('Ready for you')
    expect(html).toContain('data-run-stage="merged"')
    expect(html).not.toContain('data-run-left')
  })
  test('the address of a pull request that has no number still opens it', () => {
    expect(text(page(finishedRun({ prUrl: 'https://git.example.test/a/b/changes/9' })))).toContain('Read the pull request')
  })
})

describe('why a change was refused', () => {
  const refusal = (code: string, details: Record<string, unknown> = {}) => {
    const problem = changeProblem({ name: 'PlatformApiError', code, status: 409, details })
    return en(problem.key, problem.values)
  }
  test('in words that say what to do', () => {
    expect(refusal('run_active')).toBe('A run of this item has not ended yet. Ask again when it has.')
    expect(refusal('run_takes_no_change', { reason: 'merged' })).toContain('is merged')
    expect(refusal('run_takes_no_change', { reason: 'rounds' })).toContain('19 changes')
    expect(refusal('run_takes_no_change', { reason: 'no_thread' })).toContain('no longer in the workspace')
    expect(refusal('run_takes_no_change', { reason: 'no_steps' })).toContain('takes no more changes')
    expect(refusal('item_closed')).toContain('done or canceled')
    expect(refusal('secret_in_comment')).toContain('password or a key')
    expect(refusal('forbidden')).toBe(en('specs.cloudRun.errors.workspaceForbidden'))
    expect(refusal('feature_disabled')).toBe(en('specs.cloudRun.errors.featureDisabled'))
  })
})
