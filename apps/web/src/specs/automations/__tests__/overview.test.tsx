/**
 * LRN-1: the new Automations page through its rules (`overview-model.ts`) and its pieces with the real English strings: the numbers of
 * the month and what they open, the bars, what each of the six lines says (what starts it, what it did, who switched it, what is
 * missing with the way to it, a limit that is used up, a row of failures), who may press its switch, the question before a line is
 * made, and which automations and Recommended ones are no line.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Automation, type AutomationFacts, type AutomationLine, type AutomationOverview, type AutomationRunStatus } from '@nexgile/platform-client'
import { IDEA_TO_CODE_LINES, LINES } from '@nexgile/spec-model/automations/lines'
import { RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import { en, render, textOf } from '../../__tests__/fixtures'
import { barDay, barHeights, costWords, doneWords, dollars, failingWords, figuresOf, lineProblem, missingWords, monthOf, monthsKept, otherEntries, ownAutomations, pausedWords, runsFact, runsFilterOf, switchState, together, whenWords } from '../overview-model'
import { automationChips } from '../AutomationsHome'
import { AskedOnes, FailingOnes, Figures, Lines, MiniBars, type LinesProps } from '../OverviewParts'
import { RunStatusBadge } from '../parts'

const [A1, A2, A3, RUN, REPO, REPO2, ANN] = ['a001', 'a002', 'a003', 'b001', 'c001', 'c002', 'd001'].map((x) => `00000000-0000-4000-8000-00000000${x}`) as [string, string, string, string, string, string, string]
const DAYS = [0, 0, 1, 0, 2, 4, 0, 0, 0, 1, 1, 0, 0, 3]
const say = (key: string, values?: Record<string, string | number>) => en(key, values)
const err = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })

const TRIGGERS = Object.fromEntries(RECOMMENDED_AUTOMATIONS.map((e) => [e.id, e.trigger]))
function line(id: AutomationLine['id'], over: Partial<AutomationLine> = {}): AutomationLine {
  return {
    id,
    entryId: LINES[id].entryId,
    on: false,
    automationIds: [],
    trigger: TRIGGERS[LINES[id].entryId] as AutomationLine['trigger'],
    missing: null,
    adminsOnly: id === 'build',
    plan: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 50, monthUsd: 20, firstCheck: null },
    repositories: id === 'compare' ? { all: 1, covered: 0 } : null,
    ...over,
  }
}
const automation = (id: string, over: Partial<Automation> = {}): Automation => ({ id, name: `Automation ${id.slice(-4)}`, enabled: true, state: 'active', pausedReason: null, trigger: { type: 'feedback_created' }, action: { type: 'agent_prompt', instructions: 'x', tools: {} }, ...over }) as Automation
const facts = (automationId: string, over: Partial<AutomationFacts> = {}): AutomationFacts => ({ automationId, runs: 12, waiting: 0, pullRequests: 0, costUsd: 3.1, limitUsd: 20, days: DAYS, failing: null, waitsUntil: null, switched: null, ...over })
const FIGURES: AutomationOverview['figures'] = {
  runs: { now: 1412, before: 380 },
  endedWell: { now: 396, before: 300 },
  waited: { now: 11, before: 4, open: 2 },
  cost: { now: 61, before: 48.5, unknown: 1, limitUsd: 200 },
  found: { now: 3, before: 0 },
}
function overview(over: Partial<AutomationOverview> = {}): AutomationOverview {
  return {
    month: '2027-01',
    before: '2026-12',
    nextMonthAt: '2027-02-01T00:00:00.000Z',
    firstDay: '2027-01-07',
    figures: FIGURES,
    lines: IDEA_TO_CODE_LINES.map((id) => line(id)),
    facts: [],
    canManage: true,
    canSetRisky: true,
    ask: { manage: [], admins: [] },
    ...over,
  }
}
function lines(o: Partial<AutomationOverview> = {}, over: Partial<LinesProps> = {}): string {
  return render(
    <Lines orgSlug="acme-dev" projectKey="NEX" overview={overview(o)} automations={[]} repositories={new Map([[REPO, 'acme/shop']])} busy={null} asking={null} problem={null} said={null} onAsk={() => undefined} onSwitch={() => undefined} {...over} />,
  )
}
/** The markup of one line alone. */
const of = (html: string, id: string): string => {
  const at = html.indexOf(`data-automation-line="${id}"`)
  const next = html.indexOf('data-automation-line="', at + 10)
  return html.slice(at, next === -1 ? undefined : next)
}
const withLine = (id: AutomationLine['id'], over: Partial<AutomationLine>) => IDEA_TO_CODE_LINES.map((x) => line(x, x === id ? over : {}))

describe('the numbers', () => {
  test('five of this month beside the month before; what waits now, what is not known and the limit are said', () => {
    const words = figuresOf({ month: '2026-12', figures: FIGURES }).map((f) => [f.id, typeof f.value === 'string' ? f.value : en(f.value.key, f.value.values), f.notes.map((n) => en(n.key, n.values)), f.counts])
    expect(words).toEqual([
      ['runs', '1,412', ['380 last month'], { runs: 'runs' }],
      ['ended_well', '396', ['300 last month'], { runs: 'ended_well' }],
      ['waited', '11', ['2 wait now', '4 last month'], { runs: 'waited' }],
      ['cost', '$61 of $200', ['Cost of 1 run not known', '$48.50 last month'], { runs: 'cost' }],
      ['found', '3 differences', ['0 last month'], { foundIn: '2026-12' }],
    ])
  })

  test('without differences there are four; without a limit the cost stands alone; nothing yet is 0, not empty', () => {
    const none = { runs: { now: 0, before: 0 }, endedWell: { now: 0, before: 0 }, waited: { now: 0, before: 0, open: 0 }, cost: { now: 0, before: 0, unknown: 0, limitUsd: null }, found: null }
    expect(figuresOf({ month: '2026-12', figures: none }).map((f) => [f.value, f.notes.length])).toEqual([['0', 1], ['0', 1], ['0', 1], ['$0', 1]])
  })

  test('each opens the list of the runs that it counts, or of the differences that were found in the month, whatever became of them', () => {
    const html = render(<Figures overview={overview()} orgSlug="acme-dev" projectKey="NEX" />)
    for (const [id, href] of [['runs', '/o/acme-dev/specs/NEX/automations/runs"'], ['ended_well', 'runs?of=ended_well"'], ['waited', 'runs?of=waited"'], ['cost', 'runs?of=cost"']]) {
      expect(html.slice(html.indexOf(`data-automation-figure="${id}"`)).split('</li>')[0]).toContain(href!)
    }
    expect(html.slice(html.indexOf('data-automation-figure="found"'))).toContain('href="/o/acme-dev/specs/NEX/differences?found=2027-01"')
  })

  test('a run that asks a person something says so, not that it runs; one that ended, or waits for a yes, says that', () => {
    const badge = (status: AutomationRunStatus, asks?: boolean) => textOf(render(<RunStatusBadge status={status} asks={asks} />)).trim()
    expect([badge('running'), badge('running', false), badge('running', true)]).toEqual(['Running', 'Running', 'Waiting for an answer'])
    expect([badge('waiting', true), badge('succeeded', true), badge('canceled', true)]).toEqual(['Waiting for approval', 'Succeeded', 'Canceled'])
  })

  test('amounts: whole dollars, cents, and four decimals below a cent', () => {
    expect([200, 61.2, 0, 0.0042, 1234, 0.5].map(dollars)).toEqual(['$200', '$61.20', '$0', '$0.0042', '$1,234', '$0.50'])
  })
})

describe('what an automation did', () => {
  test('several are added up; a limit only when each has one', () => {
    const two = [facts(A1, { waiting: 1 }), facts(A2, { runs: 3, pullRequests: 2, costUsd: 0.2, days: DAYS.map(() => 1) })]
    expect(together(two)).toEqual({ runs: 15, waiting: 1, pullRequests: 2, costUsd: 3.3, limitUsd: 40, days: DAYS.map((n) => n + 1) })
    expect(together([two[0]!, facts(A2, { limitUsd: null })]).limitUsd).toBeNull()
    expect(together([])).toEqual({ runs: 0, waiting: 0, pullRequests: 0, costUsd: 0, limitUsd: null, days: [] })
  })

  test('in words', () => {
    expect([[48, 2, 0], [6, 1, 0], [1, 0, 0], [0, 0, 0], [9, 0, 8], [2, 1, 1]].map(([runs, waiting, pullRequests]) => doneWords({ runs: runs!, waiting: waiting!, pullRequests: pullRequests! }, say))).toEqual(['48 runs, 2 wait', '6 runs, 1 waits', '1 run', '0 runs', '9 runs, 8 pull requests', '2 runs, 1 pull request, 1 waits'])
    expect([costWords({ costUsd: 3.1, limitUsd: 20 }, say), costWords({ costUsd: 3.1, limitUsd: null }, say), costWords({ costUsd: 0, limitUsd: null }, say), costWords({ costUsd: 0, limitUsd: 20 }, say)]).toEqual(['$3.10 of $20', '$3.10', null, '$0 of $20'])
  })

  test("beside the heading of the runs: of how many the cost is not known, and never \"$0\" for a sum of them alone", () => {
    expect(runsFact({ total: 2, costUsd: 0.12, costUnknown: 0 }, say)).toBe('2 runs, $0.12')
    expect(runsFact({ total: 1, costUsd: 0, costUnknown: 1 }, say)).toBe('1 run, cost not known')
    expect(runsFact({ total: 5, costUsd: 0.12, costUnknown: 2 }, say)).toBe('5 runs, $0.12 · Cost of 2 runs not known')
    // failed before a model was asked, or none at all; and a server that does not say it yet
    expect(runsFact({ total: 3, costUsd: 0, costUnknown: 0 }, say)).toBe('3 runs, $0')
    expect(runsFact({ total: 0, costUsd: 0 }, say)).toBe('0 runs, $0')
  })

  test('the bars: a day with a run is seen, one without is none, and the numbers are there to read', () => {
    expect(barHeights([0, 1, 50, 100])).toEqual([0, 20, 50, 100])
    expect(barHeights([0, 0])).toEqual([0, 0])
    expect([barDay('2027-02-20', 0), barDay('2027-02-20', 13)]).toEqual(['2027-02-20', '2027-03-05'])
    const html = render(<MiniBars days={DAYS} firstDay="2027-01-07" />)
    expect(html).toContain('role="img"')
    expect(html).toContain(`aria-label="Runs on each of the last 14 days, today last: ${DAYS.join(', ')}"`)
    expect(html).toMatch(/title="Jan 20, 2027: 3 runs"/)
  })

  test('failed several times in a row: how often, why the last time, and the run to look at', () => {
    expect(failingWords({ failing: null }, 'agent_prompt', say)).toBeNull()
    expect(failingWords({ failing: { times: 3, runId: RUN, errorCode: null, skippedReason: 'quota_exceeded' } }, 'webhook', say)).toEqual({ title: 'It failed 3 times in a row', text: en('specs.automations.errors.quotaExceeded'), runId: RUN })
    expect(failingWords({ failing: { times: 4, runId: RUN, errorCode: 'webhook_unreachable', skippedReason: null } }, 'webhook', say)!.text).toBe(en('specs.automations.runErrors.webhookUnreachable'))
    expect(failingWords({ failing: { times: 4, runId: RUN, errorCode: null, skippedReason: null } }, 'webhook', say)!.text).toBe(en('specs.automations.failing.noReason'))
    // a code is said in the words of what ran: the agent, a cloud task, an agent job
    const because = (errorCode: string, action: Automation['action']['type']) => failingWords({ failing: { times: 3, runId: RUN, errorCode, skippedReason: null } }, action, say)!.text
    expect(because('turn_failed', 'agent_prompt')).toBe(en('specs.automations.runErrors.agentFailed'))
    expect(because('folder_not_trusted', 'cloud_task')).toBe(en('specs.cloudRun.errors.folderNotTrusted'))
    expect(because('runner_unavailable', 'agent_job')).toBe(en('specs.agent.errors.runnerUnavailable'))
    const html = render(<FailingOnes automations={[automation(A1), automation(A2)]} facts={[facts(A1), facts(A2, { failing: { times: 3, runId: RUN, errorCode: null, skippedReason: 'quota_exceeded' } })]} orgSlug="acme-dev" projectKey="NEX" />)
    expect(textOf(html)).toContain('“Automation a002”: It failed 3 times in a row')
    expect(html).toContain(`/automations/runs/${RUN}"`)
    expect(html.split('data-alert-card').length - 1).toBe(1)
    // one that somebody switched off is not waited for
    expect(render(<FailingOnes automations={[automation(A2, { enabled: false })]} facts={[facts(A2, { failing: { times: 3, runId: RUN, errorCode: null, skippedReason: 'quota_exceeded' } })]} orgSlug="acme-dev" projectKey="NEX" />)).not.toContain('data-alert-card')
  })
})

describe('what an automation of the team says beside its name', () => {
  const BEN = '00000000-0000-4000-8000-00000000d002'
  const asked = (over: Partial<Automation> = {}) => automation(A1, { runAs: { userId: ANN, name: 'Ann', acceptedAt: '2026-12-01T08:00:00.000Z' }, pendingRunAs: { userId: BEN, name: 'Ben' }, ...over })
  const chips = (a: Automation, me: string | null = ANN) => render(<>{automationChips(a, me)}</>)
  const words = (a: Automation, me: string | null = ANN) => automationChips(a, me).map((chip) => textOf(render(<>{chip}</>)))
  const cards = (automations: Automation[], me: string | null) => render(<AskedOnes automations={automations} me={me} orgSlug="acme" projectKey="WEB" />)

  test('on, off or paused; a newer version of its Recommended one; never more than two', () => {
    const update = { recommended: { entryId: 'review-design', version: 1, latestVersion: 2, updateAvailable: true } } as Partial<Automation>
    expect(words(automation(A1))).toEqual(['On'])
    expect(words(automation(A1, { enabled: false, state: 'disabled' }))).toEqual(['Off'])
    expect(words(automation(A1, update))).toEqual(['On', 'Update available'])
    // who has to do something comes before the newer version
    expect(words(asked(update))).toEqual(['On', 'Waits for Ben'])
  })

  test('who is asked to take it over, and what it does until then; the person asked reads "you"', () => {
    expect(words(asked(), ANN)).toEqual(['On', 'Waits for Ben'])
    expect(words(asked(), null)).toEqual(['On', 'Waits for Ben'])
    expect(words(asked(), BEN)).toEqual(['On', 'Waits for you'])
    expect(chips(asked())).toContain('title="Waiting for Ben to press Take over. Until then it runs as Ann."')
    expect(chips(asked(), BEN)).toContain('Until you press Take over, it runs as Ann.')
    // nobody runs a paused one, whoever ran it before
    expect(words(asked({ enabled: true, state: 'paused', pausedReason: 'run_as_left', runAs: null }), BEN).at(-1)).toBe('Waits for you')
    // somebody whose account is gone has no name
    expect(words(asked({ pendingRunAs: { userId: BEN, name: null } as Automation['pendingRunAs'] }))).toEqual(['On', `Waits for ${en('specs.automations.person.deleted')}`])
  })

  test('its one set time is past: it says so and not "On", for it will not run again', () => {
    const once = (over: Partial<Automation> = {}) => automation(A1, { trigger: { type: 'once', runAt: '2026-12-01T09:00:00.000Z' }, nextRunAt: null, ...over })
    expect(words(once())).toEqual(['Its time is past'])
    expect(chips(once())).toContain(`title="${en('specs.automations.list.timePast')}"`)
    expect(words(once({ nextRunAt: '2027-02-01T09:00:00.000Z' }))).toEqual(['On'])
    expect(words(once({ enabled: false, state: 'disabled' }))).toEqual(['Off'])
    // one that something else still starts has no time to be past
    expect(words(automation(A1, { nextRunAt: null }))).toEqual(['On'])
  })

  test('the person asked gets a card for each, with the way to its page; nobody else gets one', () => {
    const paused = automation(A2, { state: 'paused', pausedReason: 'run_as_left', runAs: null, pendingRunAs: { userId: BEN, name: 'Ben' } })
    const html = cards([asked(), paused, automation(A3)], BEN)
    expect(html.split('data-alert-card="question"').length - 1).toBe(2)
    expect(textOf(html)).toContain('“Automation a001” waits for you')
    expect(textOf(html)).toContain('Until you press Take over, it runs as Ann.')
    expect(textOf(html)).toContain(en('specs.automations.detail.askedYouPaused'))
    expect(html).toContain(`href="/o/acme/specs/WEB/automations/${A1}"`)
    expect(html).toContain(`href="/o/acme/specs/WEB/automations/${A2}"`)
    for (const me of [ANN, null]) expect(cards([asked(), paused], me)).toBe('')
  })
})

describe('the six lines', () => {
  test('SWI-1: an automation that a line or an offer makes has the name that the page gives the line', () => {
    // the server cannot read the page's texts, so the names stand twice
    expect(IDEA_TO_CODE_LINES.map((id) => LINES[id].name)).toEqual(IDEA_TO_CODE_LINES.map((id) => en(`specs.automations.lines.${id}.name`)))
  })

  test('in the order of the work, each with its name, what starts it and a switch with words', () => {
    const html = lines()
    expect([...html.matchAll(/data-automation-line="(\w+)"/g)].map((m) => m[1]!)).toEqual([...IDEA_TO_CODE_LINES])
    expect([...html.matchAll(/data-line-name="">([^<]+)</g)].map((m) => m[1])).toEqual(['Sort new feedback', 'Decide what to do with it', 'Build it', 'Compare code and documents', 'Keep the design in step', 'Weekly notes of what changed'])
    expect([...html.matchAll(/data-line-when="">([^<]+)</g)].map((m) => m[1])).toEqual([
      'When feedback arrives',
      'Every weekday at 06:00 (UTC), for themes that grew',
      'When a work item gets the label “build it”',
      'When code is pushed that a document links to',
      'When requirements or a design are changed',
      'Every Fri at 16:00 (UTC)',
    ])
    expect(html.match(/role="switch" aria-checked="false" aria-labelledby="[^"]+"/g)).toHaveLength(6)
    // what never ran says nothing of runs
    expect(html).not.toContain('data-line-done')
  })

  test('what starts it is told by the automation when a team changed it or made its own', () => {
    const repository = (id: string) => (id === REPO ? 'acme/shop' : null)
    expect(whenWords(line('sort'), [automation(A1)], 'en', say, repository)).toBe('When feedback arrives')
    expect(whenWords(line('compare'), [automation(A1, { trigger: { type: 'code_push', repositoryId: REPO, branches: [], linkedFilesOnly: true } as Automation['trigger'] })], 'en', say, repository)).toBe('When code is pushed that a document links to')
    expect(whenWords(line('compare'), [automation(A1, { trigger: { type: 'code_push', repositoryId: REPO, branches: ['main'] } as unknown as Automation['trigger'] })], 'en', say, repository)).toBe('A push to main in acme/shop')
    expect(whenWords(line('weekly'), [automation(A1, { trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'Europe/Berlin' } })], 'en', say, repository)).toBe('Every Mon at 09:00 (Europe/Berlin)')
  })

  test('one that is on: its runs, cost and bars, the link to it, and who switched it', () => {
    const switched = { by: { userId: ANN, name: 'Ann Admin' }, at: '2027-01-12T09:00:00.000Z' }
    const html = of(lines({ lines: withLine('sort', { on: true, automationIds: [A1] }), facts: [facts(A1, { runs: 48, waiting: 2, switched })] }, { automations: [automation(A1)] }), 'sort')
    expect(html).toContain('aria-checked="true"')
    expect(textOf(html)).toContain('48 runs, 2 wait')
    expect(textOf(html)).toContain('$3.10 of $20')
    expect(textOf(html)).toMatch(/on since Jan 12, 2027, by Ann Admin/)
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/${A1}"`)
    expect(html).toContain(`runs?automation=${A1}"`)
    // switched off by somebody who left: what it did stays, and the text says so
    const off = of(lines({ lines: withLine('sort', { on: false, automationIds: [A1] }), facts: [facts(A1, { switched: { ...switched, by: null } })] }, { automations: [automation(A1, { enabled: false, state: 'disabled' })] }), 'sort')
    expect(textOf(off)).toContain('12 runs')
    expect(textOf(off)).toContain(`off since Jan 12, 2027, by ${en('specs.automations.person.deleted')}`)
  })

  test('several automations of one line are added up and named with their repository; a repository nobody looks at can be added', () => {
    const push = (id: string, repositoryId: string, over: Partial<Automation> = {}) => automation(id, { trigger: { type: 'code_push', repositoryId, branches: [], linkedFilesOnly: true } as Automation['trigger'], ...over })
    const html = of(lines({ lines: withLine('compare', { on: true, automationIds: [A1, A2], repositories: { all: 3, covered: 1 } }), facts: [facts(A1), facts(A2, { runs: 1 })] }, { automations: [push(A1, REPO), push(A2, REPO2, { enabled: false })] }), 'compare')
    const text = textOf(html)
    expect(text).toContain('13 runs')
    expect(text).toMatch(/Automation a001 ?acme\/shop ?On · 12 runs/)
    expect(text).toMatch(/Automation a002 ?Off · 1 run/)
    expect(text).toContain('It looks at 1 of the 3 repositories.')
    expect(html).toContain('data-line-cover-all')
    const read = of(lines({ canManage: false, lines: withLine('compare', { on: true, automationIds: [A1], repositories: { all: 3, covered: 1 } }), facts: [facts(A1)] }, { automations: [push(A1, REPO)] }), 'compare')
    expect(read).not.toContain('data-line-cover-all')
  })

  test('what is missing is said with the way to it, and the switch says so too', () => {
    const at = { orgSlug: 'acme-dev', projectKey: 'NEX', repository: 'acme/shop' }
    expect((['repository', 'pushes', 'workspace', 'ai', 'switched_off'] as const).map((missing) => missingWords({ missing }, at)?.link?.href ?? null)).toEqual([
      '/o/acme-dev/specs/NEX/settings/repositories',
      '/o/acme-dev/specs/NEX/settings/repositories',
      '/o/acme-dev/agents/new?repository=acme%2Fshop&returnTo=%2Fo%2Facme-dev%2Fspecs%2FNEX%2Fautomations',
      '/o/acme-dev/settings/ai',
      null,
    ])
    // the link says where it leads
    expect((['repository', 'pushes', 'workspace', 'ai'] as const).map((missing) => en(missingWords({ missing }, at)!.link!.label))).toEqual(['Connect a repository', 'See the repositories', 'Make a workspace', 'Open the AI settings'])
    expect(missingWords({ missing: null }, at)).toBeNull()
    for (const missing of ['repository', 'pushes', 'workspace', 'ai', 'switched_off'] as const) {
      const html = of(lines({ lines: withLine('compare', { missing }) }), 'compare')
      expect(html).toContain('aria-disabled="true"')
      const note = /data-line-missing="[^"]*"/.exec(html)
      expect(note).not.toBeNull()
      const id = /<p id="([^"]+)"[^>]*data-line-missing/.exec(html)![1]!
      expect(html).toMatch(new RegExp(`aria-describedby="[^"]*${id}[^"]*"`))
      expect(textOf(html)).toContain(en(missingWords({ missing }, at)!.text))
    }
    // a line that is on is not told what it would need
    expect(of(lines({ lines: withLine('build', { on: true, missing: 'workspace', automationIds: [A1] }), facts: [facts(A1)] }, { automations: [automation(A1)] }), 'build')).not.toContain('data-line-missing')
  })

  test('who may press: nobody without the right, an Editor not on for Build it, everybody else as the line stands', () => {
    const all = { canManage: true, canSetRisky: true }
    const editor = { canManage: true, canSetRisky: false }
    const reader = { canManage: false, canSetRisky: false }
    expect(switchState(line('sort'), all)).toEqual({ can: true, asks: true })
    expect(switchState(line('sort', { automationIds: [A1] }), editor)).toEqual({ can: true, asks: false })
    expect(switchState(line('sort', { missing: 'ai' }), all)).toEqual({ can: false, why: 'missing' })
    expect(switchState(line('build', { missing: 'workspace' }), editor)).toEqual({ can: false, why: 'adminsOnly' })
    // off never needs anything
    expect(switchState(line('build', { on: true, missing: 'workspace' }), editor)).toEqual({ can: true, asks: false })
    expect(switchState(line('sort', { on: true }), reader)).toEqual({ can: false, why: 'notTheirs' })
    const html = lines({ ...reader, ask: { manage: ['Olivia Owner', 'Eddie Editor'], admins: ['Olivia Owner'] } })
    expect(textOf(html)).toContain('Only Editors and above switch these. Ask Olivia Owner, Eddie Editor.')
    expect(html.match(/aria-describedby="[^"]*automation-lines-ask"/g)).toHaveLength(6)
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(6)
    expect(textOf(of(lines({ ...editor, ask: { manage: [], admins: ['Olivia Owner'] } }), 'build'))).toContain('Only Owners and Admins of the project can switch this on. Ask Olivia Owner.')
  })

  test('a limit that is used up says until when, with the way to it for who may change it', () => {
    const waiting = (limit: 'month' | 'day', at: string, canManage = true) => of(lines({ canManage, lines: withLine('sort', { on: true, automationIds: [A1] }), facts: [facts(A1, { waitsUntil: { at, limit } })] }, { automations: [automation(A1)] }), 'sort')
    expect(textOf(waiting('month', '2027-02-01T00:00:00.000Z'))).toContain('Waits until Feb 1, 2027: its limit for the month is used up. Change its limits')
    expect(textOf(waiting('day', '2027-01-21T00:00:00.000Z'))).toContain('it had all its runs for today')
    expect(waiting('month', '2027-02-01T00:00:00.000Z', false)).not.toContain(en('specs.automations.lines.raise'))
  })

  test('one that was paused, and one that failed three times', () => {
    const paused = automation(A1, { state: 'paused', pausedReason: 'run_as_left' })
    expect(pausedWords({ on: false }, [paused])).toEqual({ key: 'specs.automations.state.pausedRunAsLeft' })
    expect(pausedWords({ on: true }, [paused])).toBeNull()
    expect(pausedWords({ on: false }, [automation(A1, { enabled: false, pausedReason: 'failing' })])).toBeNull()
    const html = of(lines({ lines: withLine('sort', { on: true, automationIds: [A1] }), facts: [facts(A1, { failing: { times: 3, runId: RUN, errorCode: 'lost', skippedReason: null } })] }, { automations: [automation(A1)] }), 'sort')
    expect(html).toContain('data-alert-card="warning"')
    expect(textOf(html)).toContain('It failed 3 times in a row')
    expect(html).toContain(`/automations/runs/${RUN}"`)
    const off = of(lines({ lines: withLine('sort', { automationIds: [A1] }), facts: [facts(A1, { failing: { times: 3, runId: RUN, errorCode: 'lost', skippedReason: null } })] }, { automations: [automation(A1, { enabled: false })] }), 'sort')
    expect(off).not.toContain('data-alert-card')
    const stopped = of(lines({ lines: withLine('sort', { automationIds: [A1] }), facts: [facts(A1, { failing: { times: 10, runId: RUN, errorCode: 'lost', skippedReason: null } })] }, { automations: [automation(A1, { state: 'paused', pausedReason: 'failing' })] }), 'sort')
    expect(textOf(stopped)).toContain('It failed 10 times in a row')
  })

  test('before it is made: what it does and may cost, the first check, and one field', () => {
    const plan = { maxCostUsdPerRun: 1, maxRunsPerDay: 24, monthUsd: 30, firstCheck: { documents: 3, estimatedCostUsd: 0.15 } }
    const html = of(lines({ lines: withLine('compare', { plan, repositories: { all: 2, covered: 0 } }) }, { asking: 'compare' }), 'compare')
    const text = textOf(html)
    expect(text).toContain('Switch on “Compare code and documents”?')
    expect(text).toContain(en('specs.automations.lines.compare.what'))
    expect(text).toContain('A run may cost up to $1, and 24 may start in a day. It starts now with a first check of 3 documents, for about $0.15.')
    expect(text).toContain('Each of the 2 repositories gets its own automation')
    expect(html.match(/<input/g)).toHaveLength(1)
    expect(html).toContain('value="30"')
    // another line is not asked
    expect(of(lines({}, { asking: 'compare' }), 'sort')).not.toContain('data-line-ask')
    // nobody entered a price for the model: no amount is made up, and the limit of the month says that it stops nothing
    const free = textOf(of(lines({ lines: withLine('compare', { plan }) }, { asking: 'compare', isUnpriced: true }), 'compare'))
    expect(free).toContain('runs may start in a day.')
    expect(free).toContain('The agent does not stop at this amount now')
    expect(free).not.toContain('$')
  })

  test('the limit as it is written', () => {
    expect(['20', ' 20.5 ', '20,5', '0.5', '1.000,50', '1,000.50'].map((s) => monthOf(s, 0.5, 100_000))).toEqual([20, 20.5, 20.5, 0.5, 1000.5, 1000.5])
    expect(['', ' ', '0.4', '-1', 'much', '100001', '1e9', 'Infinity', '1,500', '1.500', '1e', '5-'].map((s) => monthOf(s, 0.5, 100_000))).toEqual(Array(12).fill(null))
  })

  test('why a press was refused, and what it did', () => {
    expect(['needs_repository', 'needs_pushes', 'needs_workspace', 'needs_ai', 'org_paused'].map((reason) => en(lineProblem(err('conflict', { reason })).key))).toEqual([
      en('specs.automations.lines.missing.repository'),
      en('specs.automations.lines.missing.pushes'),
      en('specs.automations.lines.missing.workspace'),
      en('specs.automations.lines.missing.ai'),
      en('specs.automations.driftOffer.errors.orgPaused'),
    ])
    expect(lineProblem(err('forbidden', { reason: 'risky_setting' }, 403)).key).toBe('specs.automations.lines.adminsOnlyNobody')
    expect(lineProblem(err('validation_failed', [{ path: 'body.maxCostUsdPerMonth', message: 'x' }], 400)).month).toBe(true)
    expect(lineProblem(err('feature_disabled', {}, 403)).key).toBe('specs.automations.errors.featureDisabled')
    const problem = of(lines({}, { problem: { line: 'sort', problem: { key: 'specs.automations.lines.missing.ai' } } }), 'sort')
    expect(problem).toContain('role="alert"')
    expect(of(lines({}, { problem: { line: 'sort', problem: { key: 'specs.automations.lines.missing.ai' } } }), 'decide')).not.toContain('role="alert"')
    const said = lines({}, { said: { text: '“Compare code and documents” is on.', run: RUN } })
    expect(textOf(said)).toContain('is on. Open the first check')
  })

  test('while the answer is on its way the switch turns and a second press does nothing', () => {
    const html = of(lines({}, { busy: 'sort' }), 'sort')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('aria-disabled="true"')
    expect(of(lines({}, { busy: 'sort' }), 'decide')).not.toContain('aria-busy')
  })
})

describe('what is no line', () => {
  test('the other automations, and the other Recommended ones', () => {
    const items = [automation(A1), automation(A2), automation(A3)]
    expect(ownAutomations(items, [line('sort', { automationIds: [A2] })]).map((a) => a.id)).toEqual([A1, A3])
    const others = otherEntries(RECOMMENDED_AUTOMATIONS, IDEA_TO_CODE_LINES.map((id) => line(id)))
    expect(others).toHaveLength(RECOMMENDED_AUTOMATIONS.length - 6)
    expect(others.map((e) => e.id)).not.toContain('build-it')
  })
})

describe('the list of runs', () => {
  test('its address: what it does not know is left out', () => {
    expect(runsFilterOf('')).toEqual({ of: 'runs', month: null, automationId: null })
    expect(runsFilterOf(`?of=waited&month=2026-12&automation=${A1.toUpperCase()}`)).toEqual({ of: 'waited', month: '2026-12', automationId: A1 })
    expect(runsFilterOf('?of=skipped&month=2026-13&automation=x')).toEqual({ of: 'runs', month: null, automationId: null })
  })

  test('the months whose runs are kept', () => {
    expect(monthsKept(Date.parse('2027-01-31T23:59:59Z'))).toEqual(['2027-01', '2026-12', '2026-11', '2026-10'])
  })
})
