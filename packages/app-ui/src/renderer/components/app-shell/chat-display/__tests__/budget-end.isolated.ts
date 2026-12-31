/** CTL-1: the notice in a chat when a budget in money is used up, and the line on a thread's card. In a process of its own: each reader has a host of their own. */
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import type { WorkspaceAccess } from '../../../../host/types'
import type { Message, Session } from '../../../../../shared/types'
import { LIMIT_EVENTS, LimitEventLine, ThreadLimitLine } from '../../../projects/threads/ThreadLimitLines'
import { BudgetEndCard } from '../BudgetEndCard'

beforeAll(() => { setupI18n([initReactI18next]) })
afterEach(() => resetAppHostForTests())

const as = (memberId: string | undefined, workspaceAccess: WorkspaceAccess = 'editor', ownUse?: object) =>
  installAppHost({ ...(ownUse ? { ownUse } : {}), capabilities: { kind: 'web', isMethodAvailable: () => true }, memberId, workspaceAccess, minRoleOf: (channel: string) => cloudChannel(channel)?.minRole } as unknown as Parameters<typeof installAppHost>[0])

const tomorrow = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).toISOString()
const END: NonNullable<Message['budgetEnd']> = {
  scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: tomorrow, timeZone: 'UTC', person: 'mia', isCut: true,
  freeModel: { connection: 'own-server', model: 'small-1', name: 'Small 1' },
}
const card = (wait: Session['budgetWait'], more: { end?: Partial<typeof END>; isLast?: boolean } = {}) => {
  const message = { id: 'm1', role: 'info', content: 'x', timestamp: 1, budgetEnd: { ...END, ...more.end } } as Message
  return renderToStaticMarkup(React.createElement(BudgetEndCard, { message, sessionId: 's1', wait, isLast: more.isLast ?? true }))
}
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const WAIT = { until: tomorrow, isCut: true }

describe('the notice in a chat', () => {
  test('says to the person whose budget it is how much it was, when it goes on, and how it goes on now', () => {
    as('mia')
    expect(text(card(WAIT))).toMatch(/^Your 25 US dollars for today are used\. The step was finished, and nothing is lost\. It goes on tomorrow at 12:00\sAM\. Go on with a free model Do not go on by itself Small 1 costs nothing\./)
  })

  test('tells nobody else in the workspace the amount', () => {
    for (const reader of ['adam', undefined]) {
      as(reader)
      expect(text(card(WAIT))).toStartWith("Today's budget of the person whom this work is for is used.")
      expect(card(WAIT)).not.toContain('25')
      resetAppHostForTests()
    }
  })

  test('offers no free model where the workspace has none', () => {
    as('mia')
    const html = card(WAIT, { end: { freeModel: undefined } })
    expect(html).not.toContain('free model')
    expect(html).toContain('Do not go on by itself')
  })

  test('says that it does not go on by itself any more, and still offers the free model', () => {
    as('mia')
    const said = text(card({ ...WAIT, isLeft: true }))
    expect(said).toContain('nothing is lost. It does not go on by itself. Write a message when you want to go on.')
    expect(said).not.toContain('tomorrow')
    expect(said).not.toContain('Do not go on by itself')
    expect(said).toContain('Go on with a free model')
  })

  test('is only history once the chat went on, or when there is a newer one', () => {
    as('mia')
    for (const html of [card(null), card(undefined), card(WAIT, { isLast: false })]) {
      expect(text(html)).toBe('Your 25 US dollars for today are used. The step was finished, and nothing is lost.')
      expect(html).not.toContain('<button')
    }
  })

  test('leaves a thread to its project, and gives a viewer no buttons', () => {
    as('mia')
    expect(card({ ...WAIT, isOfThread: true })).not.toContain('budget-end-leave')
    expect(card({ ...WAIT, isOfThread: true })).toContain('budget-end-free')
    resetAppHostForTests()
    as('victor', 'viewer')
    expect(card(WAIT)).not.toContain('<button')
  })
})

describe('asking for more (CTL-2)', () => {
  const Ask = ({ end, onGiven }: { end: typeof END; onGiven?(): void }) => React.createElement('button', { type: 'button' }, `Ask about ${end.scope} ${end.period}${onGiven ? '' : ', and nothing starts'}`)
  const hasAsk = (html: string) => html.includes('Ask about')

  test('is offered while the chat waits: to the person whose budget it is, first of all buttons, also for what their group shares', () => {
    as('mia', 'editor', { Ask })
    expect(text(card(WAIT))).toContain('Ask about person day Go on with a free model Do not go on by itself')
    const shared = text(card(WAIT, { end: { scope: 'group', group: 'Mobile', amountUsd: 600 } }))
    expect(shared).toStartWith('The budget of Mobile for today is used.')
    expect(shared).toContain('Ask about group day')
    // not once it went on
    for (const html of [card(null), card(WAIT, { isLast: false })]) expect(hasAsk(html)).toBe(false)
    // whoever may only read the workspace still has a budget of their own
    resetAppHostForTests()
    as('mia', 'viewer', { Ask })
    expect(hasAsk(card(WAIT))).toBe(true)
  })

  test('the chat goes on once there is more, but not where the person may not write, nor where they said that it does not go on by itself', () => {
    as('mia', 'editor', { Ask })
    expect(card(WAIT)).not.toContain('nothing starts')
    expect(card({ ...WAIT, isLeft: true })).toContain('nothing starts')
    resetAppHostForTests()
    as('mia', 'viewer', { Ask })
    expect(card(WAIT)).toContain('nothing starts')
  })

  test('is offered to nobody for the budget of somebody else, and to everybody for that of the organisation', () => {
    as('adam', 'editor', { Ask })
    expect(hasAsk(card(WAIT))).toBe(false)
    expect(text(card(WAIT, { end: { scope: 'group', group: undefined } }))).toStartWith("Today's budget of the group that this work counts in is used.")
    expect(hasAsk(card(WAIT, { end: { scope: 'group' } }))).toBe(false)
    expect(hasAsk(card(WAIT, { end: { scope: 'organization' } }))).toBe(true)
  })

  test('where the platform has no such page, as in an older one, the notice is as before', () => {
    as('mia', 'editor', {})
    expect(hasAsk(card(WAIT))).toBe(false)
    expect(card(WAIT)).toContain('budget-end-free')
  })
})

describe('in a project', () => {
  const { amountUsd: _, freeModel: __, ...kept } = END
  const line = (thread: Partial<ThreadRecord>) => text(renderToStaticMarkup(React.createElement(ThreadLimitLine, { thread: { id: 't1', running: true, ...thread } as ThreadRecord })))
  const retry = { kind: 'budget' as const, attempt: 1, since: tomorrow, until: tomorrow, detail: 'as an older app says it', budgetEnd: kept }

  test('a thread that waits says why and until when', () => {
    as('mia')
    expect(line({ retry })).toMatch(/^Your budget for today is used\. The step was finished, and nothing is lost\. It goes on tomorrow at 12:00\sAM\.$/)
    expect(line({ retry: { ...retry, budgetEnd: undefined } })).toBe('as an older app says it')
    resetAppHostForTests()
    as('adam')
    expect(line({ retry })).toStartWith("Today's budget of the person whom this work is for is used.")
  })

  test("the project's chat says that its coordinator waits", () => {
    as('mia')
    const entry = { id: 'e1', at: tomorrow, kind: 'event', event: 'budget_end', budgetEnd: { ...kept, isCut: undefined, scope: 'organization', period: 'month' }, detail: 'x' } as unknown as Extract<ProjectChatEntry, { kind: 'event' }>
    expect(LIMIT_EVENTS.has('budget_end')).toBe(true)
    expect(text(renderToStaticMarkup(React.createElement(LimitEventLine, { entry })))).toMatch(/^The organisation's budget for this month is used\. Nothing is lost\. It goes on tomorrow at 12:00\sAM\. What came in meanwhile waits for it\.$/)
  })
})
