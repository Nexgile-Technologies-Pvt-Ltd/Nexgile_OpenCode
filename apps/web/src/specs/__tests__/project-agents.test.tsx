/**
 * SHL-4 without a browser: "Agents at work" and "Go on where you were". The words of a line for each of the five kinds in each state, where it
 * leads, the box in each state (nothing yet, nothing, five of twelve, a kind that is missing, an error), when the list is read again, and
 * the last four things with why they matter now. What is in the list says the server (apps/platform-api/src/specs/__tests__/agents-at-work.integration.ts);
 * that a line changes by itself says `e2e/specs/specs-home-agents.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_WORK_KINDS, AGENT_WORK_STATES, type AgentsAtWork, type AgentWork, type AgentWorkKind, type ProjectBegin, type ProjectOpened, type ProjectOpenedDocument, type ProjectOpenedWorkItem } from '@nexgile/platform-client'
import { AgentsAtWorkView, type AgentsAtWorkProps } from '../home/AgentsAtWork'
import { belowWords, idleWords, knownWork, nextTimeWords, partsText, recordingTime, retryHref, sideWords, waitWords, workHref, workParts, writtenShare, WORK_KIND_KEYS } from '../home/agents-at-work'
import { beginEntries, type BeginOf } from '../home/begin'
import { GoOnView, type GoOnViewProps } from '../home/GoOn'
import { GO_ON_SHOWN, goOnEntries } from '../home/opened'
import type { RecentEntry } from '../home/recent'
import { newerWork, nextQuestion, ReadSoon, WORK_GAP_MS, WORK_SETTLE_MS } from '../home/use-agents-at-work'
import { matchSpecsRoute } from '../paths'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'SHOP' }
const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AGO = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

type Of<K extends AgentWorkKind> = Extract<AgentWork, { kind: K }>
const every = <K extends AgentWorkKind>(kind: K, n = 9) => ({ id: `${kind}:${ID(n)}`, kind, state: 'running' as const, since: AGO(18), errorCode: null, mayRetry: false })
const document = { documentId: ID(1), specId: ID(2), specSlug: 'saved-baskets', specName: 'Saved baskets', kind: 'requirements' as const, name: null, title: 'Requirements' }

const WORK: { [K in AgentWorkKind]: Of<K> } = {
  cloud_run: {
    ...every('cloud_run'), runId: ID(9), item: { key: 'SHOP-2', title: 'Merge the older basket' }, story: null, moreItems: 0, automation: null, mode: 'code', step: 'tests',
    waitsFor: null, waitsForItems: null, pullRequest: null, failedStep: null, recordingSeconds: null, workspaceId: null,
  },
  automation_run: { ...every('automation_run'), runId: ID(9), automation: { id: ID(8), name: 'Read what people say' }, action: 'agent_prompt', test: false, step: 'read', decisions: null, webhookStatus: null },
  chat_answer: { ...every('chat_answer'), chatId: ID(7), messageId: ID(9), about: null, step: 'write', progress: null, questions: 0 },
  recovery_run: { ...every('recovery_run'), runId: ID(9), of: 'write', step: 'working', waitsFor: null, progress: { done: 3, total: 8 } },
  document_job: { ...every('document_job'), jobId: ID(9), job: 'refine', document, spec: { slug: 'saved-baskets', name: 'Saved baskets' }, step: 'working', suggestions: null },
}
const said = (work: AgentWork) => partsText(workParts(work, en, 'en'))
const side = (work: AgentWork) => sideWords(work, en, NOW, 'en')
const below = (work: AgentWork) => belowWords(work, en, 'en')

describe('the words of a line', () => {
  test('at work: what, which step and since when', () => {
    const lines = AGENT_WORK_KINDS.map((kind) => [said(WORK[kind]), side(WORK[kind])])
    expect(lines).toEqual([
      ['Building SHOP-2 Merge the older basket', 'testing, 18 min'],
      ['Automation Read what people say', 'reading, 18 min'],
      ['Answering you', 'writing, 18 min'],
      ['Writing the specs from the code', '3 of 8 areas, 18 min'],
      ['Improving Saved baskets › Requirements', '18 min'],
    ])
  })

  test('every kind in every state has words, and none of them is a key, a code or a hole', () => {
    for (const kind of AGENT_WORK_KINDS) {
      expect(en(WORK_KIND_KEYS[kind])).not.toStartWith('specs.')
      for (const state of AGENT_WORK_STATES) {
        for (const errorCode of [null, 'internal', 'a_code_of_next_year']) {
          const work = { ...WORK[kind], state, errorCode } as AgentWork
          const all = [said(work), side(work), below(work) ?? ''].join(' | ')
          expect(all).not.toMatch(/undefined|null|NaN|specs\.|\{\{|a_code_of_next_year|[\ue000-\ue00f]/)
          expect(said(work).length).toBeGreaterThan(5)
        }
      }
    }
  })

  test('each step of a cloud run, of an answer and of a recovery has its word', () => {
    const steps = (work: AgentWork, all: readonly string[]) => all.map((step) => side({ ...work, step, progress: null } as AgentWork).replace(', 18 min', ''))
    expect(steps(WORK.cloud_run, ['starting', 'plan', 'build', 'check', 'tests', 'try', 'pull_request'])).toEqual(['starting', 'reading', 'building', 'a second agent checks', 'testing', 'trying it out', 'opening the pull request'])
    expect(steps(WORK.chat_answer, ['read', 'search', 'code', 'write', 'ask', 'other'])).toEqual(['reading', 'searching', 'reading the code', 'writing', 'asking', '18 min'])
    expect(steps(WORK.recovery_run, ['planning', 'working'])).toEqual(['planning', '18 min'])
  })

  test('WHL-4: a run that writes, in features and helpers; its bar only while it goes on and the end is known', () => {
    const run = (writing: { written: number; all: number | null; helpers: number }, over: Partial<Of<'recovery_run'>> = {}) => ({ ...WORK.recovery_run, writing, ...over })
    const now = run({ written: 14, all: 23, helpers: 6 })
    expect([said(now), side(now), below(now), writtenShare(now)]).toEqual(['Writing the specification of the product', '14 of 23 features, 18 min', '6 helpers are at work. What is written can be read already.', 61])
    const first = run({ written: 0, all: 1, helpers: 1 })
    expect([side(first), below(first), writtenShare(first)]).toEqual(['0 of 1 feature, 18 min', '1 helper is at work.', 0])
    const open = run({ written: 1204, all: null, helpers: 0 })
    expect([side(open), below(open), writtenShare(open)]).toEqual(['1,204 features, 18 min', null, null])
    const stands = run({ written: 14, all: 23, helpers: 0 }, { state: 'needs_you', waitsFor: 'person' })
    expect([below(stands), writtenShare(stands)]).toEqual([null, 61])
    const failed = run({ written: 14, all: 23, helpers: 0 }, { state: 'failed', errorCode: 'internal' })
    expect([side(failed), writtenShare(failed), writtenShare(WORK.recovery_run), writtenShare(WORK.chat_answer)]).toEqual(['failed 18 minutes ago', null, null, null])
  })

  test('what a cloud run waits for', () => {
    const waits = (over: Partial<Of<'cloud_run'>>) => waitWords({ ...WORK.cloud_run, state: 'waits', step: null, ...over }, en, 'en')
    expect(waits({ waitsFor: 'place' })).toBe('waits for a place')
    expect(waits({ waitsFor: 'answer', state: 'needs_you' })).toBe('waits for an answer')
    expect(waits({ waitsFor: 'budget' })).toBe("waits for tomorrow, today's budget is used up")
    expect(waits({ waitsFor: 'turn' })).toBe('waits for its turn')
    expect(waits({ waitsFor: 'ai' })).toBe('waits for its AI model and tries again by itself')
    expect(waits({ waitsFor: 'work', waitsForItems: { keys: ['SHOP-3'], count: 1 } })).toBe('waits for SHOP-3')
    expect(waits({ waitsFor: 'work', waitsForItems: { keys: ['SHOP-3', 'SHOP-4', 'SHOP-5'], count: 7 } })).toBe('waits for SHOP-3, SHOP-4, SHOP-5, and 4 more')
    // items that the person may not see have no name here
    expect(waits({ waitsFor: 'work', waitsForItems: { keys: [], count: 2 } })).toBe('waits for other work')
    expect(waits({ waitsFor: 'work', waitsForItems: null })).toBe('waits for other work')
    expect(side({ ...WORK.cloud_run, state: 'waits', step: null, waitsFor: 'place', since: AGO(130) })).toBe('waits for a place, 2 hr, 10 min')
  })

  test('a run that waits for a decision says whose, and for what; a recovery run why it stands', () => {
    const run = { ...WORK.automation_run, state: 'needs_you' as const, step: null, decisions: { count: 3, tool: 'triage_feedback', mayDecide: true } }
    expect([side(run), below(run)]).toEqual(['waits for your decision, 18 min', 'Triage feedback items, and 2 more decisions'])
    expect(side({ ...run, decisions: { ...run.decisions, mayDecide: false } })).toBe('waits for a decision, 18 min')
    const stands = (['start', 'person', 'budget', 'failures', 'agent_unavailable', 'next_day'] as const).map((waitsFor) => waitWords({ ...WORK.recovery_run, waitsFor }, en, 'en'))
    expect(new Set(stands).size).toBe(6)
    expect(said({ ...WORK.recovery_run, state: 'needs_you', waitsFor: 'start' })).toBe('The plan to write the specs from the code')
    expect(said({ ...WORK.recovery_run, of: 'check', state: 'needs_you', waitsFor: 'start' })).toBe('The plan to check the specs against the code')
    // WLK-1: a whole product from one tree may have no code at all, so nothing says "from the code"
    const whole = { ...WORK.recovery_run, isWhole: true as const }
    expect([said({ ...whole, state: 'needs_you', waitsFor: 'start' }), said({ ...whole, step: 'reading' }), said({ ...whole, writing: { written: 1, all: 8, helpers: 1 } }), said({ ...whole, state: 'done', step: null })]).toEqual(['The tree of the whole product', 'Making the tree of the whole product', 'Writing the specification of the product', 'Wrote the specification of the product'])
    // WLK-5: without the numbers of its pages, as they are not told of a run that is over or where the switch is off
    const stopped = { ...whole, state: 'stopped' as const, step: null }
    expect([said(whole), said(stopped), said({ ...stopped, progress: null }), said({ ...stopped, isWhole: undefined })]).toEqual(['Writing the specification of the product', 'Writing the specification of the product', 'Making the tree of the whole product', 'Writing the specs from the code'])
  })

  test('the agent asks its person: one question, three, and about what', () => {
    const asks = (questions: number, about: Of<'chat_answer'>['about'] = null) => said({ ...WORK.chat_answer, state: 'needs_you', questions, about })
    expect([asks(1), asks(3), asks(2, { title: 'Design', specName: 'Saved baskets' })]).toEqual(['Asks you a question', 'Asks you 3 questions', 'Asks you 2 questions about Saved baskets › Design'])
  })

  test('what came of it: the pull request, the recording, the step that failed, the suggestions', () => {
    const built = { ...WORK.cloud_run, state: 'done' as const, step: null, since: AGO(5) }
    const pullRequest = { url: 'https://github.test/acme/shop/pull/211', number: 211 }
    expect([said(built), side(built)]).toEqual(['Built SHOP-2 Merge the older basket', '5 minutes ago'])
    expect([said({ ...built, pullRequest }), side({ ...built, pullRequest, recordingSeconds: 48 })]).toEqual(['Built SHOP-2, pull request 211', 'video 0:48, 5 minutes ago'])
    expect(said({ ...built, pullRequest: { ...pullRequest, number: null } })).toBe('Built SHOP-2, pull request')
    expect(side({ ...built, failedStep: 'tests' })).toBe('tests failed, 5 minutes ago')
    expect([said({ ...built, story: 'Saved baskets', moreItems: 2 }), said({ ...WORK.cloud_run, story: 'Saved baskets', moreItems: 0 })]).toEqual(['Built Saved baskets, 3 work items', 'Building Saved baskets, 1 work item'])
    const job = { ...WORK.document_job, state: 'done' as const, since: AGO(5) }
    expect([0, 1, 4, null].map((suggestions) => side({ ...job, suggestions }))).toEqual(['no suggestions, 5 minutes ago', '1 suggestion, 5 minutes ago', '4 suggestions, 5 minutes ago', '5 minutes ago'])
    expect([0, 9, 60, 754].map(recordingTime)).toEqual(['0:00', '0:09', '1:00', '12:34'])
  })

  test('a failure is one sentence, and somebody who stopped it needs none', () => {
    for (const kind of AGENT_WORK_KINDS) {
      const failed = { ...WORK[kind], state: 'failed', since: AGO(60), errorCode: 'internal' } as AgentWork
      expect(side(failed)).toBe('failed 1 hour ago')
      const sentence = below(failed)
      expect(sentence).toBeString()
      expect(sentence!.length).toBeLessThan(200)
    }
    expect(side({ ...WORK.cloud_run, state: 'stopped', since: AGO(60) })).toBe('stopped 1 hour ago')
    expect(below({ ...WORK.cloud_run, state: 'stopped' })).toBeNull()
  })

  test('what stands since yesterday or longer counts days', () => {
    const since = (minutes: number) => side({ ...WORK.cloud_run, state: 'waits', step: null, waitsFor: 'place', since: AGO(minutes) })
    expect([since(1439), since(1440), since(30 * 60 + 4), since(9 * 1440)]).toEqual(['waits for a place, 23 hr, 59 min', 'waits for a place, 1 day', 'waits for a place, 1 day', 'waits for a place, 9 days'])
  })

  test('a computer whose clock is behind counts from nothing, not backwards', () => {
    expect(side({ ...WORK.cloud_run, since: AGO(-3) })).toBe(side({ ...WORK.cloud_run, since: AGO(0) }))
  })

  test('names keep what is in them: braces, a tag, a mark of the sentence itself', () => {
    for (const name of ['{{what}} $t(specs.x)', '<img src=x onerror=alert(1)>', 'a & b "c"', 'سلة المشتريات']) {
      expect(said({ ...WORK.automation_run, automation: { id: ID(8), name } })).toBe(`Automation ${name}`)
      expect(said({ ...WORK.cloud_run, item: { key: 'SHOP-2', title: name } })).toBe(`Building SHOP-2 ${name}`)
    }
  })
})

describe('where a line leads', () => {
  test('to the run, on a page there is', () => {
    const ways = AGENT_WORK_KINDS.map((kind) => workHref(WORK[kind], PLACE)!)
    expect(ways).toEqual([
      `/o/acme/specs/SHOP/items/SHOP-2/runs/${ID(9)}`,
      `/o/acme/specs/SHOP/automations/runs/${ID(9)}`,
      `/o/acme/specs/SHOP/ask?chat=${ID(7)}`,
      `/o/acme/specs/SHOP/recovery?run=${ID(9)}`,
      '/o/acme/specs/SHOP/s/saved-baskets/requirements',
    ])
    for (const way of ways) expect(matchSpecsRoute(way.split('?')[0]!.slice('/o/acme/specs/'.length)).page).not.toBe('notFound')
  })

  test('a task without an item: its own workspace, else the automation that started it, else nowhere', () => {
    const task = { ...WORK.cloud_run, item: null }
    expect(workHref({ ...task, workspaceId: ID(5) }, PLACE)).toContain(ID(5))
    expect(workHref({ ...task, automation: { runId: ID(6), name: 'Weekly' } }, PLACE)).toBe(`/o/acme/specs/SHOP/automations/runs/${ID(6)}`)
    expect(workHref(task, PLACE)).toBeNull()
    expect(workHref({ ...WORK.document_job, document: null }, PLACE)).toContain('/s/saved-baskets')
  })

  test('try again is there for who may, and only then', () => {
    for (const kind of AGENT_WORK_KINDS) {
      const failed = { ...WORK[kind], state: 'failed' } as AgentWork
      expect(retryHref(failed, PLACE)).toBeNull()
      expect(retryHref({ ...failed, mayRetry: true }, PLACE)).toStartWith('/o/acme/specs/SHOP/')
    }
  })
})

describe('when the next automation starts', () => {
  const words = (at: string, now: string, zone: string) => nextTimeWords(at, Date.parse(now), en, 'en-GB', zone)
  test('today, tomorrow, a day of this week, a date', () => {
    const now = '2026-12-23T12:00:00Z'
    expect([words('2026-12-23T16:00:00Z', now, 'UTC'), words('2026-12-24T09:00:00Z', now, 'UTC'), words('2026-12-25T16:00:00Z', now, 'UTC'), words('2026-12-29T16:00:00Z', now, 'UTC'), words('2026-12-30T16:00:00Z', now, 'UTC')])
      .toEqual(['today at 16:00', 'tomorrow at 09:00', 'on Friday at 16:00', 'on Tuesday at 16:00', 'on 30 December at 16:00'])
  })
  test('over the turn of the year: tomorrow is tomorrow, and a date of the next year says so', () => {
    expect(words('2027-01-01T00:00:00Z', '2026-12-31T23:50:00Z', 'UTC')).toBe('tomorrow at 00:00')
    expect(words('2027-01-11T09:00:00Z', '2026-12-31T23:50:00Z', 'UTC')).toBe('on 11 January 2027 at 09:00')
    // in Auckland the new year has begun by then
    expect(words('2027-01-11T09:00:00Z', '2026-12-31T23:50:00Z', 'Pacific/Auckland')).toBe('on 11 January at 22:00')
    expect(words('2027-12-31T23:45:00Z', '2027-01-02T09:00:00Z', 'UTC')).toBe('on 31 December at 23:45')
  })
  test('the day is the one where the person is', () => {
    expect(words('2026-12-23T23:30:00Z', '2026-12-23T12:00:00Z', 'Asia/Kolkata')).toBe('tomorrow at 05:00')
    expect(words('2026-12-24T03:00:00Z', '2026-12-23T12:00:00Z', 'America/New_York')).toBe('today at 22:00')
    expect(words('2026-12-24T10:30:00Z', '2026-12-23T11:00:00Z', 'Pacific/Kiritimati')).toBe('tomorrow at 00:30')
  })
  test('the night with an hour less or more is still one night', () => {
    // 29 March 2026 has 23 hours in Berlin, 25 October 2026 has 25
    expect(words('2026-03-29T21:30:00Z', '2026-03-28T22:30:00Z', 'Europe/Berlin')).toBe('tomorrow at 23:30')
    expect(words('2026-10-25T22:30:00Z', '2026-10-24T22:30:00Z', 'Europe/Berlin')).toBe('today at 23:30')
    expect(words('2026-10-26T00:00:00Z', '2026-10-24T21:00:00Z', 'Europe/Berlin')).toBe('on Monday at 01:00')
  })
  test('the line: none without automations, by the clock, at once, and when something changes', () => {
    const idle = (on: number, nextAt: string | null) => idleWords({ on, nextAt }, NOW, en, 'en-GB', 'UTC')
    expect(idle(0, null)).toBeNull()
    expect(idle(2, '2026-12-25T16:00:00Z')).toBe('Nothing runs. The next one is on Friday at 16:00.')
    expect(idle(2, '2026-12-23T11:59:00Z')).toBe('Nothing runs. The next one starts now.')
    expect(idle(1, null)).toBe('Nothing runs. An automation starts when something in the project changes.')
  })
})

describe('the box', () => {
  const list = (items: AgentWork[], over: Partial<AgentsAtWork> = {}): AgentsAtWork => ({ total: items.length, active: items.length, items, automations: { on: 0, nextAt: null }, missing: [], ...over })
  const box = (work: AgentsAtWork | null, over: Partial<AgentsAtWorkProps> = {}) =>
    render(<AgentsAtWorkView work={work} place={PLACE} now={NOW} locale="en" isWhole={false} isReading={false} problem={null} showAll={() => {}} showFirst={() => {}} retry={() => {}} {...over} />)
  const many = (count: number) => Array.from({ length: count }, (_, n): AgentWork => ({ ...WORK.cloud_run, id: `cloud_run:${ID(n + 20)}`, runId: ID(n + 20) }))

  test('nothing yet: the heading and a place for the lines; nothing at all: no box', () => {
    expect(textOf(box(null))).toContain('Agents at work')
    expect(box(null)).toContain('aria-busy="true"')
    expect(box(list([]))).toBe('')
  })

  test('nothing runs, but automations are on: one line, no list', () => {
    const html = box(list([], { automations: { on: 1, nextAt: null } }))
    expect(textOf(html)).toContain('Nothing runs. An automation starts when something in the project changes.')
    expect(html).not.toContain('<ul')
  })

  test('something ended today and nothing runs: both the result and the next one', () => {
    const html = box(list([{ ...WORK.cloud_run, state: 'done', step: null }], { active: 0, automations: { on: 1, nextAt: null } }))
    expect(html).toContain('data-work-state="done"')
    expect(textOf(html)).toContain('Nothing runs.')
    expect(textOf(box(list([WORK.cloud_run], { automations: { on: 1, nextAt: null } })))).not.toContain('Nothing runs.')
  })

  test('five of twelve, and "7 more" opens the rest', () => {
    const first = box(list(many(5), { total: 12, active: 12 }))
    expect(first.match(/<li /g)).toHaveLength(5)
    expect(first).toMatch(/<button[^>]*aria-expanded="false"[^>]*>7 more<\/button>/)
    const whole = box(list(many(12)), { isWhole: true })
    expect(whole.match(/<li /g)).toHaveLength(12)
    expect(whole).toMatch(/<button[^>]*aria-expanded="true"[^>]*>Show fewer<\/button>/)
    expect(whole).not.toContain('not shown')
    // while the whole list is on its way the first five stay
    expect(box(list(many(5), { total: 12 }), { isWhole: true, isReading: true })).not.toContain('not shown')
    expect(textOf(box(list(many(50), { total: 61 }), { isWhole: true }))).toContain('11 more are not shown.')
    expect(box(list(many(5)))).not.toContain('<button')
  })

  test('a kind that could not be read is named, and the box does not say that nothing runs', () => {
    const html = textOf(box(list([], { missing: ['automation_run', 'recovery_run'], automations: { on: 1, nextAt: null } })))
    expect(html).toContain('Runs of automations')
    expect(html).toContain('Specs from the code')
    expect(html).not.toContain('Nothing runs')
  })

  test('a kind of a newer platform is left out, also of the number', () => {
    const items = [WORK.cloud_run, { ...WORK.cloud_run, id: 'dream:1', kind: 'dream' } as unknown as AgentWork]
    expect(knownWork(items)).toHaveLength(1)
    const html = box(list(items))
    expect(html.match(/<li /g)).toHaveLength(1)
    expect(html).not.toContain('<button')
  })

  test('an error of the whole list keeps the lines and offers to try again', () => {
    const html = box(list(many(5), { total: 12 }), { isWhole: true, problem: { messageKey: 'specs.errors.unavailable', retryable: true } as unknown as AgentsAtWorkProps['problem'] })
    expect(html.match(/<li /g)).toHaveLength(5)
    expect(html).not.toContain('not shown')
  })

  test('the run and its pull request are two links, neither in the other', () => {
    const html = box(list([{ ...WORK.cloud_run, state: 'done', step: null, pullRequest: { url: 'https://github.test/acme/shop/pull/211', number: 211 } }]))
    expect(html).toMatch(/<a [^>]*href="https:\/\/github\.test\/acme\/shop\/pull\/211"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<a /)
    // the comma is of neither
    expect(html).toMatch(/SHOP-2<\/strong><\/a><span>, <\/span><a /)
    expect(textOf(html)).toContain('(opens in a new tab)')
  })

  test('a failed run says why and offers what it is about; without the right it only says why', () => {
    const failed = { ...WORK.cloud_run, state: 'failed' as const, step: null, errorCode: 'internal' }
    expect(box(list([{ ...failed, mayRetry: true }]))).toContain('aria-label="Try again: Building SHOP-2 Merge the older basket"')
    expect(box(list([failed]))).not.toContain('data-work-again')
  })

  test('a name with a tag in it stays text, and a line without a page of its own is no link', () => {
    const html = box(list([{ ...WORK.automation_run, automation: { id: ID(8), name: '<img src=x onerror=alert(1)>' } }]))
    expect(html).not.toContain('<img')
    expect(box(list([{ ...WORK.cloud_run, item: null }]))).not.toContain('<a ')
  })
})

describe('when the list is read again', () => {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  test('changes that come together are one question', async () => {
    let reads = 0
    const soon = new ReadSoon(async () => void reads++)
    for (let n = 0; n < 20; n++) soon.tell()
    expect(reads).toBe(0)
    await wait(WORK_SETTLE_MS + 60)
    expect(reads).toBe(1)
    soon.end()
  })
  test('what changes while it reads is asked for once more after a pause, also when the first question failed', async () => {
    const at: number[] = []
    const soon = new ReadSoon(async () => {
      at.push(performance.now())
      await wait(50)
      if (at.length === 1) throw new Error('gone')
    })
    soon.tell()
    await wait(WORK_SETTLE_MS + 20)
    for (let n = 0; n < 5; n++) soon.tell()
    await wait(WORK_GAP_MS + 150)
    expect(at).toHaveLength(2)
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(WORK_GAP_MS)
    soon.end()
  })
  test('after the page is left nothing is asked', async () => {
    let reads = 0
    const soon = new ReadSoon(async () => void reads++)
    soon.tell()
    soon.end()
    soon.tell()
    await wait(WORK_SETTLE_MS + 60)
    expect(reads).toBe(0)
  })
  test('of two answers the one that was asked for last counts', () => {
    const answer = (total: number) => ({ work: { total } as AgentsAtWork, asked: nextQuestion() })
    const [older, newer] = [answer(1), answer(2)]
    expect([newerWork(older, newer), newerWork(newer, older), newerWork(null, older), newerWork(newer, null), newerWork(null, null)]).toEqual([newer, newer, older, newer, null])
  })
})

describe('go on where you were', () => {
  const recent = (n: number, kind: RecentEntry['kind'] = 'document', label = `Page ${n}`): RecentEntry => ({ kind, id: ID(n), label, href: `/o/acme/specs/SHOP/x/${n}`, at: NOW - n * 60_000 })
  const doc = (n: number, over: Partial<ProjectOpenedDocument> = {}): ProjectOpenedDocument => ({ documentId: ID(n), kind: 'requirements', title: 'Requirements', specName: 'Basket merge', asksApproval: false, comments: 0, suggestions: 0, ...over })
  const item = (n: number, over: Partial<ProjectOpenedWorkItem> = {}): ProjectOpenedWorkItem => ({ workItemId: ID(n), key: `SHOP-${n}`, title: 'Pay by card', status: 'in_progress', blockedReason: null, agentAtWork: false, ...over })
  const lines = (recents: RecentEntry[], opened: ProjectOpened | null) => goOnEntries(recents, opened, en, NOW, 'en').map((e) => [e.itemKey, e.name, e.detail, e.isUrgent])

  const MEMBER = { allowed: [] } as unknown as GoOnViewProps['project']
  const box = (recents: RecentEntry[], opened: ProjectOpened | null, over: Partial<GoOnViewProps> = {}) =>
    render(<GoOnView recents={recents} opened={opened} isAsked place={PLACE} project={MEMBER} now={NOW} locale="en" onShowAround={() => {}} {...over} />)

  test('as in the picture: a requirement, a design, a blocked item, a page of knowledge', () => {
    const recents = [recent(20), recent(21), recent(12, 'workItem'), recent(22)]
    const opened = { documents: [doc(20), doc(21, { kind: 'design', specName: 'Checkout service' }), doc(22, { kind: 'knowledge', specName: null, title: 'Kick-off with customer service' })], workItems: [item(12, { status: 'blocked', blockedReason: 'the card provider has not answered' })], files: [] }
    expect(lines(recents, opened)).toEqual([
      [null, 'Basket merge', 'Requirement, 20 minutes ago', false],
      [null, 'Checkout service', 'Design, 21 minutes ago', false],
      ['SHOP-12', 'Pay by card', 'Blocked: the card provider has not answered', true],
      [null, 'Kick-off with customer service', 'Knowledge, 22 minutes ago', false],
    ])
  })

  test('the reason that weighs most is the one that is said', () => {
    const detail = (over: Partial<ProjectOpenedDocument>) => goOnEntries([recent(1)], { documents: [doc(1, over)], workItems: [], files: [] }, en, NOW, 'en')[0]!.detail
    expect(detail({ asksApproval: true, comments: 2, suggestions: 3 })).toBe('Waits for your approval')
    expect(detail({ comments: 2, suggestions: 3 })).toBe('2 comments for you')
    expect(detail({ suggestions: 1 })).toBe('1 suggestion to decide')
    const of = (over: Partial<ProjectOpenedWorkItem>) => goOnEntries([recent(1, 'workItem')], { documents: [], workItems: [item(1, over)], files: [] }, en, NOW, 'en')[0]!
    expect(of({ agentAtWork: true }).detail).toBe('An agent builds it')
    expect(of({ status: 'blocked', blockedReason: '', agentAtWork: true })).toMatchObject({ detail: 'An agent builds it', isUrgent: true })
    expect(of({ status: 'blocked', blockedReason: '' }).detail).toMatch(/, 1 minute ago$/)
  })

  test('each kind of document has a word of its own list', () => {
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks', 'system_design', 'product', 'steering', 'skill', 'knowledge', 'feature', 'contract', 'of_next_year'] as ProjectOpenedDocument['kind'][]) {
      const [entry] = goOnEntries([recent(1)], { documents: [doc(1, { kind })], workItems: [], files: [] }, en, NOW, 'en')
      expect(entry!.detail).toMatch(/^[A-Z][\w ]+, 1 minute ago$/)
    }
  })

  test('four of them; what is gone or hidden makes room for the next', () => {
    const recents = Array.from({ length: 10 }, (_, n) => recent(n + 1))
    const opened = { documents: [1, 4, 5, 6, 7].map((n) => doc(n)), workItems: [], files: [] }
    expect(goOnEntries(recents, opened, en, NOW, 'en').map((e) => e.id)).toEqual([1, 4, 5, 6].map(ID))
    expect(GO_ON_SHOWN).toBe(4)
  })

  test('a file of Knowledge by its name of now; one that is gone or hidden makes room', () => {
    const recents = [recent(30, 'file', 'Kick-off.md'), recent(31, 'file', 'Old.md'), recent(32)]
    expect(lines(recents, { documents: [doc(32)], workItems: [], files: [{ fileId: ID(30), name: 'First talk.md' }] })).toEqual([
      [null, 'First talk.md', 'File, 30 minutes ago', false],
      [null, 'Basket merge', 'Requirement, 32 minutes ago', false],
    ])
    expect(lines(recents.slice(0, 1), null)).toEqual([[null, 'Kick-off.md', 'File, 30 minutes ago', false]])
  })

  test('before the server answered, or when it cannot: as the browser remembers it', () => {
    expect(lines([recent(1, 'document', 'Basket merge › Requirements'), recent(2, 'workItem', 'SHOP-2 Pay')], null)).toEqual([
      [null, 'Basket merge › Requirements', '1 minute ago', false],
      [null, 'SHOP-2 Pay', '2 minutes ago', false],
    ])
  })

  test('the box: nothing opened yet says so; names stay text', () => {
    const view = (recents: RecentEntry[], opened: ProjectOpened | null = null, isAsked = true) => box(recents, opened, { isAsked })
    expect(view([])).toContain('data-home-continue-empty')
    expect(textOf(view([]))).toContain('Go on where you were')
    expect(textOf(view([]))).not.toContain('Reading where to begin')
    // before the answer it may still say where to begin
    expect(view([], null, false)).not.toContain('data-home-continue-empty')
    expect(textOf(view([], null, false))).toContain('Reading where to begin')
    expect(textOf(view([recent(1)], null, false))).not.toContain('Reading where to begin')
    const html = view([recent(1, 'document', '<img src=x onerror=alert(1)>')])
    expect(html).not.toContain('<img')
    expect(view([recent(1)], { documents: [], workItems: [], files: [] })).toContain('data-home-continue-empty')
  })

  describe('where to begin', () => {
    const BEGIN: ProjectBegin = {
      about: [{ documentId: ID(31), kind: 'product', name: 'product', title: 'The shop' }, { documentId: ID(32), kind: 'steering', name: 'users', title: 'Who buys' }],
      changed: [{ documentId: ID(33), specSlug: 'saved-basket', kind: 'requirements', title: 'Saved basket', at: AGO(120) }, { documentId: ID(34), specSlug: 'empty', kind: 'bugfix', title: 'Basket is empty', at: AGO(3000) }],
      free: 1234,
      people: ['Olivia Owner', 'Eddie Editor'],
    }
    const begin = (over: Partial<ProjectBegin> = {}, more: Partial<BeginOf> = {}) =>
      beginEntries({ ...BEGIN, ...over }, { place: PLACE, project: MEMBER, opened: new Set(), now: NOW, locale: 'en', ...more }, en).map((e) => [e.name, e.detail, e.href])
    const answer = (over: Partial<ProjectBegin> = {}, documents: ProjectOpenedDocument[] = []): ProjectOpened => ({ documents, workItems: [], files: [], begin: { ...BEGIN, ...over } })

    test('what it is about, what changed last, what nobody has and who runs it, each with the way there', () => {
      expect(begin()).toEqual([
        ['The shop', 'What the project is about', '/o/acme/specs/SHOP/product/product'],
        ['Who buys', 'What the project is about', '/o/acme/specs/SHOP/product/users'],
        ['Saved basket', 'Requirement, changed 2 hours ago', '/o/acme/specs/SHOP/s/saved-basket/requirements'],
        ['Basket is empty', 'Bug report, changed 2 days ago', '/o/acme/specs/SHOP/s/empty/bugfix'],
        ['1,234 work items that nobody has', 'You can take one', '/o/acme/specs/SHOP/items?view=all&status=backlog,ready&assignee=none'],
        ['Olivia Owner and Eddie Editor run the project', 'Ask them what you do not find', '/o/acme/specs/SHOP/settings/members'],
      ])
      for (const [, , href] of begin()) expect(matchSpecsRoute(href!.split('?')[0]!.slice('/o/acme/specs/'.length)).page).not.toBe('notFound')
    })

    test('one of each has its own words; nothing of a kind has no line', () => {
      expect(begin({ about: [], changed: [], free: 1, people: ['Olivia Owner'] }).map(([name, detail]) => [name, detail])).toEqual([
        ['1 work item that nobody has', 'You can take it'],
        ['Olivia Owner runs the project', 'Ask them what you do not find'],
      ])
      expect(begin({ about: [], changed: [], free: 0, people: [] })).toEqual([])
      expect(beginEntries(undefined, { place: PLACE, project: MEMBER, opened: new Set(), now: NOW, locale: 'en' }, en)).toEqual([])
    })

    test('what was opened is no place to begin any more; whoever sees less has no page of the people', () => {
      expect(begin({}, { opened: new Set([ID(31), ID(33)]) }).map(([name]) => name)).toEqual(['Who buys', 'Basket is empty', '1,234 work items that nobody has', 'Olivia Owner and Eddie Editor run the project'])
      const guest = begin({ people: ['Olivia Owner'] }, { project: { ...MEMBER, guest: true } })
      expect(guest.at(-1)).toEqual(['Olivia Owner runs the project', 'Ask them what you do not find', null])
    })

    test('the box: its title alone for somebody who opened nothing, below their list for somebody who opened something', () => {
      const first = box([], answer())
      expect(textOf(first)).toContain('Where to begin')
      expect(textOf(first)).not.toContain('Go on where you were')
      expect(first).toMatch(/<h2[^>]*>Where to begin/)
      expect(first).not.toContain('data-home-continue-empty')
      const second = box([recent(31, 'document', 'The shop')], answer({}, [doc(31, { kind: 'product', specName: null, title: 'The shop' })]))
      expect(second).toMatch(/<h2[^>]*>Go on where you were[^]*<h3[^>]*>Where to begin/)
      expect(second.match(/The shop/g)).toHaveLength(1)
      // everything in it was opened
      const over = box([recent(31)], answer({ about: [BEGIN.about[0]!], changed: [], free: 0, people: [] }, [doc(31)]))
      expect(over).not.toContain('data-home-where-to-begin')
    })

    test('the agent shows somebody around only where they may ask it; a name with a tag in it stays text', () => {
      expect(box([], answer())).toContain('data-home-show-around')
      expect(box([], answer(), { onShowAround: null })).not.toContain('data-home-show-around')
      expect(box([], answer({ people: ['<img src=x onerror=alert(1)>'], about: [{ ...BEGIN.about[0]!, title: '<b>x</b>' }] }))).not.toMatch(/<img|<b>/)
    })
  })
})
