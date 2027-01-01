/**
 * CWK-2: the box in an item, the page of a run and Ask for a change, rendered with the real English strings (`react-dom/server`): the same
 * parts as in the pictures of the task, who sees what, what each end says, and what a screen reader is told.
 */
import { describe, expect, test } from 'bun:test'
import type { CloudRun, CloudRunStepModel, SpecsAction, WorkItemDetail } from '@nexgile/platform-client'
import { ALLOWED, en, project, render, textOf } from '../../../__tests__/fixtures'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { ME, OTHER, workItem } from '../../__tests__/fixtures'
import { changeProblem } from '../../cloud-run-model'
import { CloudRunBox, type CloudRunBoxProps } from '../CloudRunBox'
import { RunOnPage } from '../CloudRunPage'
import { AT_TESTS, before, cloudRun, FINISHED, finishedRun, notSetUp, NOW, PR_URL, RUN_ID, step, TRIED_STEP, triedLine, triedOut } from './fixtures'
import { pullRequestHost } from '../run-model'
import { RunNotes } from '../RunNotes'
import { OrgRoute } from '../../../../shell/OrgRoute'
import type { SessionStore } from '../../../../shell/session'

const noop = () => {}
const text = (html: string) => textOf(html).replace(/\s+/g, ' ')

/** Nothing is asked while a page is drawn on the server. */
const client = { call: () => { throw new Error('not here') } } as unknown as SpecsClient
const box = (runs: CloudRun | readonly CloudRun[], more: Partial<CloudRunBoxProps> = {}) =>
  render(<CloudRunBox orgId="o" client={client} onRetry={noop} orgSlug="acme-dev" projectKey="SHOP" itemKey="SHOP-2" runs={Array.isArray(runs) ? runs : [runs as CloudRun]} me={ME} allowed={ALLOWED.editor} pullRequest={null} now={NOW} onStop={noop} {...more} />)

const page = (run: CloudRun, more: { me?: string; allowed?: readonly SpecsAction[]; links?: unknown[]; isStopping?: boolean; status?: WorkItemDetail['status'] } = {}) =>
  render(
    <RunOnPage
      org={{ orgId: 'o', slug: 'acme-dev', name: 'Acme' } as never}
      project={{ ...project(), key: 'SHOP', allowed: [...(more.allowed ?? ALLOWED.editor)] }}
      itemKey="SHOP-2"
      item={workItem({ key: 'SHOP-2', title: 'Keep the basket for thirty days', ...(more.links ? { links: more.links as never } : {}), ...(more.status ? { status: more.status } : {}) })}
      run={run}
      now={NOW}
      client={client}
      onReload={noop}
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
  test('a run whose AI model did not answer says so with the words of the provider, and not that it works', () => {
    const waiting = cloudRun({ errorCode: 'ai_limit', errorMessage: 'Too many requests. Try again in an hour.' })
    for (const shown of [box(waiting), page(waiting)]) {
      expect(shown).toContain('data-run-tries-again="ai_limit"')
      expect(text(shown)).toContain(en('specs.cloudRun.waits.aiLimit'))
      expect(text(shown)).toContain('Too many requests. Try again in an hour.')
      expect(shown).not.toContain('data-run-now')
      expect(shown).not.toContain('data-run-end')
      expect(shown).toContain('data-stage="aiWaits"')
    }
    expect(text(box(waiting))).toContain('Cowork waits for the AI model')
    expect(text(box(waiting))).not.toContain('Cowork builds this')
    expect(text(page(waiting))).toContain('Waits for the AI model')
    expect(text(box(cloudRun({ errorCode: 'ai_failed', errorMessage: null })))).toContain(en('specs.cloudRun.waits.aiFailed'))
    // the bill comes before what follows from it
    const unpaid = text(box(cloudRun({ errorCode: 'ai_failed', errorMessage: '402 Payment Required: add credit to go on.' })))
    expect(unpaid.indexOf('Why it waits: 402 Payment Required')).toBeGreaterThanOrEqual(0)
    expect(unpaid.indexOf(en('specs.cloudRun.waits.aiFailed'))).toBeGreaterThan(unpaid.indexOf('402 Payment Required'))
    // it goes on: the words are gone, and what it does now stands there again
    for (const shown of [box(cloudRun()), page(cloudRun())]) {
      expect(shown).not.toContain('data-run-tries-again')
      expect(shown).toContain('data-run-now')
    }
    // the code of a run that ended, or one that nobody knows, is no such wait
    expect(box(cloudRun({ status: 'failed', errorCode: 'ai_limit' }))).not.toContain('data-run-tries-again')
    expect(box(cloudRun({ errorCode: 'a_code_of_next_year' }))).not.toContain('data-run-tries-again')
  })

  test('Try now is there for who may, while it waits; not with a server that does not know it', () => {
    for (const errorCode of ['ai_limit', 'ai_failed']) {
      for (const shown of [box, page].map((view) => view(cloudRun({ errorCode, mayTryNow: true })))) expect(shown).toMatch(/<button[^>]*data-run-try-now[^>]*>Try now<\/button>/)
      for (const mayTryNow of [false, undefined]) expect(box(cloudRun({ errorCode, mayTryNow }))).not.toContain('data-run-try-now')
    }
    expect(box(cloudRun({ mayTryNow: true }))).not.toContain('data-run-try-now')
  })

  test('a model that does not answer: who looks after the connection of the organisation finds it from here', () => {
    const as = (role: string, run: CloudRun) => {
      const snapshot = { status: 'signedIn', session: { currentOrgId: 'org', memberships: [{ orgId: 'org', slug: 'acme-dev', name: 'Acme', role }] } }
      const store = { snapshot: () => snapshot, subscribe: () => () => undefined, ensureLoaded: async () => undefined } as unknown as SessionStore
      return render(<OrgRoute slug="acme-dev" store={store}><RunNotes client={client} orgId="o" orgSlug="acme-dev" projectKey="SHOP" run={run} now={NOW} /></OrgRoute>)
    }
    const asAdmin = (run: CloudRun) => as('admin', run)
    expect(asAdmin(cloudRun({ errorCode: 'ai_failed' }))).toMatch(/<a[^>]*href="\/o\/acme-dev\/settings\/ai"/)
    // at a limit there is nothing to repair, and a run that works says nothing of it
    for (const run of [cloudRun({ errorCode: 'ai_limit' }), cloudRun()]) expect(asAdmin(run)).not.toContain('data-run-ai-settings')
    for (const role of ['editor', 'viewer']) {
      expect(as(role, cloudRun({ errorCode: 'ai_failed' }))).toContain('data-run-tries-again')
      expect(as(role, cloudRun({ errorCode: 'ai_failed' }))).not.toContain('data-run-ai-settings')
    }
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
  test('what nobody could look at before the change was ready is said in words, not only by a sign (QAL-1)', () => {
    const steps = [
      step('plan', 'not_possible', { reason: 'no_plan' }), step('build', 'done'), step('check', 'done'),
      step('tests', 'not_possible', { reason: 'tests_unread' }), step('try', 'not_possible', { reason: 'not_started', summary: 'Nobody has said how it starts.' }), step('pull_request', 'done'),
    ]
    const unchecked = (html: string) => [...html.matchAll(/data-run-unchecked="(\w+)"/g)].map(([, name]) => name)
    const html = box(finishedRun({ steps }))
    expect(unchecked(html)).toEqual(['tests', 'try'])
    expect(text(html)).toContain('Tests: Tests ran, but how many passed could not be read.')
    expect(text(html)).toContain('Tries it out: The application could not be started, so only the tests ran.')
    // It was built, and nothing failed
    expect(html).not.toContain('data-trouble')
    // With one that failed, both are said
    const both = box(finishedRun({ steps: steps.map((s) => (s.step === 'tests' ? step('tests', 'failed', { reason: 'tests_failed', numbers: { failed: 2, total: 22, passed: 20 } }) : s)) }))
    expect(unchecked(both)).toEqual(['try'])
    expect(text(both)).toContain('Tests: 2 of 22 tests failed.')
    // A step that this project does not have, one that is over, and a run that is still at work say nothing
    expect(unchecked(box(finishedRun({ steps: [step('build', 'done'), step('try', 'not_possible', { reason: 'not_set_up' }), step('pull_request', 'done')] })))).toEqual([])
    expect(unchecked(box(finishedRun()))).toEqual([])
    expect(unchecked(box(cloudRun({ steps })))).toEqual([])
    // Without a reason of the platform it still says that it was not possible
    const bare = box(finishedRun({ steps: [step('build', 'done'), step('check', 'not_possible'), step('pull_request', 'done')] }))
    expect(text(/<p[^>]*data-run-unchecked="check"[^>]*>.*?<\/p>/.exec(bare)?.[0] ?? '')).toBe('Second agent checks: not possible')
  })
  test('a run that just finished looks for its pull request, and not for one that nobody asked for', () => {
    const justNow = (reason?: 'not_wanted') => finishedRun({ prUrl: null, finishedAt: before(0), steps: [step('build', 'done'), reason ? step('pull_request', 'not_possible', { reason }) : step('pull_request', 'done')] })
    for (const view of [box, page]) {
      expect(text(view(justNow()))).toContain('The pull request is being looked up.')
      expect(text(view(justNow('not_wanted')))).not.toContain('The pull request is being looked up.')
    }
    expect(text(page(justNow('not_wanted')))).toContain('Nobody asked for a pull request. The work is on its branch.')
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
  test('CWK-7: each step says which model did it and what it cost, by the word; the name is in the tooltip', () => {
    const one = (role: CloudRunStepModel['role'], kind: CloudRunStepModel['kind'], model: string, costUsd: number | null, insteadOf: CloudRunStepModel['insteadOf'] = null): CloudRunStepModel => ({ role, kind, model, costUsd, insteadOf })
    const steps = [
      step('plan', 'done', { seconds: 240, models: [one('readers', 'middle', 'gpt-5.5', 0.1), one('builder', 'strong', 'gpt-5.5-pro', 0.3)] }),
      step('build', 'done', { seconds: 600, models: [one('builder', 'strong', 'gpt-5.5-pro', 1.5)] }),
      step('check', 'done', { seconds: 60, models: [one('checker', 'strong', 'gpt-5.5-pro', 0), one('checker', 'strong', 'gpt-5.5', 0.2, { model: 'gpt-5.5-pro', why: 'no_answer' })] }),
      step('tests', 'done', { seconds: 60, models: [one('builder', null, 'house model', 0.02)] }),
      step('pull_request', 'done', { models: [one('summary', 'quick', 'gpt-5.5-mini', 0.001, { model: 'gpt-5-nano', why: 'not_offered' })] }),
    ]
    const html = page(finishedRun({ model: 'strong', steps }))
    const lines = [...html.matchAll(/data-run-step-models="">([^]*?)<\/p>/g)].map((m) => [...m[1]!.matchAll(/<span title="([^"]*)">([^<]*)</g)].map((s) => `${textOf(s[2]!)} [${textOf(s[1]!)}]`))
    expect(lines).toEqual([
      ['Readers: Recommended model, $0.10 [gpt-5.5]', 'Builder: Strong model, $0.30 [gpt-5.5-pro]'],
      ['Strong model, $1.50 [gpt-5.5-pro]'],
      ['Strong model [gpt-5.5-pro]', 'Strong model, $0.20 [gpt-5.5 instead of gpt-5.5-pro]'],
      ['The workspace&#x27;s own model, $0.02 [house model]'].map(textOf),
      ['Quick model, $0.0010 [gpt-5.5-mini instead of gpt-5-nano]'],
    ])
    const said = text(html)
    expect(said).toContain('The first model did not answer. The next one that fits did the work.')
    expect(said).toContain('A model that was chosen for this is no longer offered. The next one that fits does its work.')
    expect(html).toContain('data-run-model="strong"')
    expect(said).not.toMatch(/gpt|house model/)
    // A Viewer reads which one, without the money
    const viewer = page(finishedRun({ steps: steps.map((s) => ({ ...s, models: s.models.map((m) => ({ ...m, costUsd: null })) })), seesCosts: false, spentUsd: null }), { me: OTHER, allowed: ALLOWED.viewer })
    expect(text(viewer)).not.toContain('$')
    expect(text(viewer)).toContain('Readers: Recommended model Builder: Strong model')
  })
  test('a model without a price: the page and the box say that the cost is not known, never "$0 of $5"', () => {
    for (const html of [page(finishedRun({ spentUsd: 0 })), box(finishedRun({ spentUsd: 0 }))]) {
      expect(text(html)).toContain('cost not known')
      expect(text(html)).not.toContain('$0 of')
    }
    expect(page(finishedRun({ spentUsd: 0 }))).toContain('data-run-cost="unknown"')
    expect(text(page(finishedRun({ spentUsd: 0 })))).toContain('Not known: nobody entered a price for this model, so the limit does not stop the run.')
    expect(page(finishedRun())).toContain('data-run-cost=""')
  })
  test('CWK-7: a model that is gone is said once for the run, before a step ran and after; a run that names none is as it was', () => {
    const replacedModels = [{ model: 'gpt-5.5', insteadOf: 'gpt-5.5-pro' }]
    const html = page(cloudRun({ replacedModels }))
    expect(html).toContain('title="gpt-5.5 instead of gpt-5.5-pro" data-run-replaced=""')
    const said = step('build', 'running', { models: [{ role: 'builder', kind: 'strong', model: 'gpt-5.5', costUsd: 0.1, insteadOf: { model: 'gpt-5.5-pro', why: 'not_offered' } }] })
    const later = page(cloudRun({ replacedModels, steps: [said] }))
    expect(later.match(/title="gpt-5\.5 instead of gpt-5\.5-pro" data-run-replaced/g)).toHaveLength(1)
    expect(later).not.toContain('data-run-step-replaced')
    // It went after the round had begun: only the workspace knows
    expect(page(cloudRun({ steps: [said] }))).toContain('data-run-replaced')
    const old = page(finishedRun())
    for (const none of ['data-run-step-models', 'data-run-replaced', 'data-run-model']) expect(old).not.toContain(none)
    // Nothing is set, so each step has the workspace's own model: the line about the word is not needed
    expect(page(finishedRun({ steps: [step('build', 'done', { models: [{ role: 'builder', kind: null, model: 'house', costUsd: 1, insteadOf: null }] })] }))).not.toContain('data-run-model')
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
    expect(text(viewer)).toContain('What is left: whoever looks after the code reads the pull request, and merges it if it is right. That puts the change into the code.')
  })
  test('what is left stands above the steps, with the link to copy for whoever merges (QAL-1)', () => {
    const html = page(finishedRun())
    expect(html.indexOf('data-run-left=""')).toBeGreaterThan(html.indexOf('data-run-pr='))
    expect(html.indexOf('data-run-left=""')).toBeLessThan(html.indexOf('data-run-did'))
    expect(html).toMatch(/data-run-merge="".*Copy the link for them.*data-run-did/s)
    expect(page(finishedRun({ prUrl: 'https://git.acme.test/changes/7' }))).not.toContain('Copy the link for them')
  })
  test('what is left says where: on the Git host, and in the thread for who may open it', () => {
    const where = (html: string) => [...html.matchAll(/<a href="([^"]*)"[^>]*data-run-merge-(?:host|thread)="[^>]*>([^<]*)</g)].map((m) => m[2])
    expect(where(page(finishedRun()))).toEqual(['Merge it on GitHub', 'Merge it in its thread'])
    expect(page(finishedRun())).toMatch(new RegExp(`<a href="${PR_URL}"[^>]*data-run-merge-host="GitHub"`))
    expect(where(page(finishedRun({ mayOpen: false }), { me: OTHER, allowed: ALLOWED.viewer }))).toEqual(['Merge it on GitHub'])
    expect(where(page(finishedRun({ threadId: null })))).toEqual(['Merge it on GitHub'])
    // an address of a host that nobody knows: only the thread, and no line at all without one
    expect(where(page(finishedRun({ prUrl: 'https://git.acme.test/changes/7' })))).toEqual(['Merge it in its thread'])
    expect(page(finishedRun({ prUrl: 'https://git.acme.test/changes/7', mayOpen: false }))).not.toContain('data-run-merge=')
    for (const [url, host] of [
      ['https://github.acme.test/shop/web/pull/219', 'GitHub'],
      ['https://gitlab.com/acme/shop/-/merge_requests/5', 'GitLab'],
      ['https://dev.azure.com/acme/Shop/_git/web/pullrequest/7', 'Azure DevOps'],
      ['https://bitbucket.org/acme/shop/pull-requests/3', 'Bitbucket'],
      ['https://bitbucket.acme.test/projects/SHOP/repos/web/pull-requests/3/overview', 'Bitbucket'],
    ] as const) expect(pullRequestHost(url)).toBe(host)
    // nothing to merge: a merged one, a closed one, and a run that still works
    for (const html of [page(finishedRun()), page(finishedRun(), { links: [{ id: 'x', kind: 'pull_request', ref: { url: PR_URL, state: 'closed' } }] })]) expect(html).not.toContain('data-run-in-code')
    for (const state of ['merged', 'closed']) expect(page(finishedRun(), { links: [{ id: 'x', kind: 'pull_request', ref: { url: PR_URL, state } }] })).not.toContain('data-run-merge')
  })
  test('a merged pull request is not ready for anybody', () => {
    const html = page(finishedRun({ mayAskForChange: false }), { links: [{ id: 'x', kind: 'pull_request', ref: { url: PR_URL, state: 'merged' } }] })
    expect(text(html)).not.toContain('Ready for you')
    expect(html).toContain('data-run-stage="merged"')
    expect(html).not.toContain('data-run-left')
    // whoever does not work with code knows from it whether customers have it (QAL-1)
    expect(text(html)).toContain('The change is in the code now. Customers have it once a new version goes live, which Nexgile does not see.')
  })
  test('the address of a pull request that has no number still opens it', () => {
    expect(text(page(finishedRun({ prUrl: 'https://git.example.test/a/b/changes/9' })))).toContain('Read the pull request')
  })
})

describe('Try again on the page of a run', () => {
  const ofItem = (status: WorkItemDetail['status'], run: Partial<CloudRun>, allowed: readonly SpecsAction[] = ALLOWED.editor) => page(cloudRun(run), { allowed, status })
  test('leads to the dialog of the item, for a run that did not get to its end', () => {
    for (const status of ['failed', 'stopped', 'refused'] as const) {
      const shown = ofItem('ready', { status, errorCode: 'internal' })
      expect(shown).toContain('data-run-try-again')
      expect(shown).toContain('href="/o/acme-dev/specs/SHOP/items/SHOP-2?runInCloud=1"')
    }
  })
  test('is not there while it works, after it built the item, and for who only reads', () => {
    for (const status of ['queued', 'starting', 'running', 'needs_you', 'finished'] as const) expect([status, ofItem('ready', { status }).includes('data-run-try-again')]).toEqual([status, false])
    expect(ofItem('ready', { status: 'failed' }, ALLOWED.viewer)).not.toContain('data-run-try-again')
  })
  test('is not there when nothing is left to do, nor for the run of a whole story', () => {
    for (const status of ['done', 'canceled', 'in_review'] as const) expect([status, ofItem(status, { status: 'failed' }).includes('data-run-try-again')]).toEqual([status, false])
    expect(ofItem('in_progress', { status: 'failed' })).toContain('data-run-try-again')
    expect(ofItem('ready', { status: 'failed', itemKeys: ['SHOP-2', 'SHOP-3'] })).not.toContain('data-run-try-again')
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

describe('Done when, as an agent found it in the running application', () => {
  const WITH_TRY = FINISHED.map((s) => (s.step === 'try' ? TRIED_STEP : s))
  const tried = (o: Parameters<typeof triedOut>[0] = {}, run: Partial<CloudRun> = {}) => page(finishedRun({ steps: WITH_TRY, tries: [triedOut(o)], ...run }))
  const card = (html: string) => /<section[^>]*data-run-done-when[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''

  test('the parts of the picture: each line with its result, what was seen and the time, beside the step', () => {
    const html = tried()
    expect(text(html)).toContain('Tried it out 7 min')
    expect(text(html)).toContain('All 3 "Done when" lines hold')
    const said = text(card(html))
    const parts = ['Done when', '3 of 3 hold', 'Holds: Every item of both baskets is there', 'I tried line 1 and saw it.', '0:14', 'The higher number wins', '0:38', 'A failed merge keeps this basket', '0:55', 'Tried in the running application by an agent that does not know the change.']
    const places = parts.map((part) => said.indexOf(part))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    // it stands above where it worked
    expect(html.indexOf('data-run-done-when')).toBeLessThan(html.indexOf('data-run-about'))
  })
  test('a result stands in words for who hears the page, and the time says of what it is', () => {
    const html = card(tried({ lines: [triedLine(1), triedLine(2, 'does_not_hold'), triedLine(3, 'could_not_try', { second: undefined })] }))
    expect([...html.matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1]!.trim())).toEqual(['Holds:', '0:14 in the recording', 'Does not hold:', '0:38 in the recording', 'Could not be tried:'])
    expect(text(html)).toContain('1 of 3 hold')
  })
  test('without a try the page is as it was', () => {
    for (const run of [finishedRun(), finishedRun({ tries: [triedOut({ state: 'not_started', why: 'it ended', lines: [] })] })]) expect(page(run)).not.toContain('data-run-done-when')
  })
  test('what a user can do wrong, the addresses that were refused, and how it was used', () => {
    const html = card(tried({ kind: 'web', phone: true, extras: [{ what: 'Paying twice', result: 'does_not_hold', sentence: 'It took the money twice.', second: 61 }], refused: ['cdn.example.com', 'fonts.example.com'] }))
    const said = text(html)
    for (const part of ['What a user can do wrong', 'Does not hold: Paying twice', 'It took the money twice.', '1:01', 'asked for addresses outside the workspace and did not get them: cdn.example.com and fonts.example.com', '.nexgile/start.json', 'also in the window of a phone']) expect(said).toContain(part)
    expect(text(card(tried({ refused: ['cdn.example.com'] })))).toContain('asked for an address outside the workspace and did not get it: cdn.example.com.')
    expect(text(card(tried({ kind: 'api', recordingSeconds: null, lines: [triedLine(1, 'holds', { second: undefined })] })))).toMatch(/1 of 1 holds.*Tried with requests to the running application/)
  })
  test('while it is repaired, after files were changed, and from the round before', () => {
    const wrong = { lines: [triedLine(1, 'does_not_hold')] }
    const at = (state: 'waits' | 'running') => cloudRun({ steps: [step('build', 'done'), step('try', state)], tries: [triedOut(wrong)] })
    expect(text(page(at('waits')))).toContain('What does not hold went back to the agent that built it.')
    expect(text(tried(wrong, { steps: [step('try', 'failed', { reason: 'does_not_hold' })] }))).not.toContain('went back')
    expect(text(card(tried({}, { steps: [step('try', 'not_possible', { reason: 'try_outdated' })] })))).toContain('The code was changed after it was tried out.')
    expect(text(page(cloudRun({ round: 2, tries: [triedOut()] })))).toContain('This was tried in round 1, before the last change was asked for.')
  })
  test('words of a page stay words', () => {
    const html = card(tried({ lines: [triedLine(1, 'holds', { text: '<b>All</b>', sentence: 'Saw <img src=x onerror=alert(1)>' })] }))
    expect(html).toContain('&lt;img src=x')
    expect(html).not.toMatch(/<img|<b>/)
  })
})

describe('what the second agent left (CWK-3)', () => {
  const left = (over: Partial<NonNullable<CloudRun['left']>> = {}) => finishedRun({ left: { at: before(5), lines: [], ...over } })
  const card = (html: string) => /<section[^>]*data-run-left-for-you="">.*?<\/section>/s.exec(html)?.[0]

  test('each line with how much it weighs, what it is about, what is wrong and where; a list with a heading', () => {
    const html = card(page(left({
      lines: [
        { weight: 'stops', criterion: 2, place: 'src/basket.ts:41', text: 'The basket is emptied too early.' },
        { weight: 'should', rule: 'Names of days', text: 'A week is not named.' },
        { weight: 'note', text: 'The text of the note beside a lamp that is no longer sold.' },
      ],
      more: 3,
    })))!
    expect(html).toContain('aria-labelledby="run-left"')
    expect(html).toContain('<h2 id="run-left"')
    expect([...html.matchAll(/data-run-left-line="(\w+)"/g)].map((m) => m[1])).toEqual(['stops', 'should', 'note'])
    const said = text(html)
    for (const part of ['Left for you', 'Put right before you merge', '"Done when" line 2', 'The basket is emptied too early.', 'src/basket.ts:41', 'Should be put right', 'Names of days', 'To know', 'beside a lamp', '3 more had no room here.']) expect(said).toContain(part)
  })
  test('nobody checked it: why, for each reason, and to read it with more care', () => {
    for (const [notChecked, words] of [['budget', 'the budget was used up before'], ['no_answer', 'the checker gave no answer'], ['unreadable', 'nothing that can be read as text'], ['ended', 'the run ended before the check']] as const) {
      const said = text(card(page(left({ notChecked })))!)
      expect(said).toContain('No second agent checked this change')
      expect(said).toContain(words)
      expect(said).toContain('with more care')
    }
  })
  test('no card when nothing is left, while the round is worked on, and for an API that does not know it', () => {
    for (const run of [left(), finishedRun(), cloudRun(), { ...finishedRun(), left: undefined as never }]) expect(card(page(run))).toBeUndefined()
  })
  test('words of an agent are text: nothing in them is drawn or can be pressed', () => {
    const html = card(page(left({ lines: [{ weight: 'note', rule: '<b>x</b>', place: '<i>', text: '<img src=x onerror=alert(1)> [here](https://evil.test) @olivia' }] })))!
    expect(html).not.toMatch(/<img|<b>|<i>|<a /)
    expect(text(html)).toContain('[here](https://evil.test) @olivia')
  })
})
