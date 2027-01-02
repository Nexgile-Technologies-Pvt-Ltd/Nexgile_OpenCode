/**
 * What the Feedback screen shows (FDB-2), with the real English strings: the question with the agent's sentence and the answers for
 * each person and state, a decision with who, when and why, what people said with where it came from, the bars with their table,
 * what is connected, the two groups of the list, and the history. Words that people wrote never become markup.
 */
import { describe, expect, test } from 'bun:test'
import { DndContext } from '@dnd-kit/core'
import type { FeedbackSummary, ThemeReport } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { often, summary, T0, theme, uuid } from '../../__tests__/fixtures'
import { ConnectedView } from '../Connected'
import { DeskList, type DeskListProps } from '../DeskList'
import { HowOften } from '../HowOften'
import { isBeingBuilt, THEMES_SHOWN } from '../model'
import { moveChoices, MoveNotice, type Movable, type Moves } from '../moves'
import { HistoryList, historyOf } from '../ThemeHistory'
import { RunLead } from '../ThemePane'
import { WhatNext, type WhatNextProps } from '../WhatNext'
import { WhatPeopleSaid } from '../WhatPeopleSaid'
import { detail, given, ITEM, report, verdict } from './fixtures'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}

const box = (o: Partial<WhatNextProps> = {}) => render(<WhatNext orgSlug="acme" projectKey="SHOP" theme={detail()} canTriage now={NOW} giving={null} problem={null} wasDecided={false} isAsking={false} onAnswer={noop} onAsk={noop} onStart={noop} {...o} />)
const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*data-desk-answer="(\w+)"[^>]*>/g)].map(([tag, answer]) => ({ tag, answer }))

describe('What should happen?', () => {
  test('the agent’s sentence stands before the answers; the one it would take is marked and not pressed', () => {
    const markup = box({ theme: detail({ next: { workItem: ITEM }, look: { verdict: verdict() } }) })
    expect(textOf(markup)).toContain('This is a known gap, not a bug: Saved basket 001 asks for it and SHOP-2 builds it.')
    expect(markup.indexOf('data-desk-verdict')).toBeLessThan(markup.indexOf('data-desk-answers'))
    expect(buttons(markup).map((b) => b.answer)).toEqual(['raise', 'fix', 'write', 'not_now'])
    expect(buttons(markup).filter((b) => b.tag.includes('data-desk-suggested')).map((b) => b.answer)).toEqual(['raise'])
    expect(markup).not.toContain('aria-pressed')
    // the mark is told to a screen reader too
    const id = /aria-describedby="([^"]+)"/.exec(buttons(markup)[0]!.tag)![1]!
    expect(markup).toContain(`<span id="${id}" class="hidden">${en('specs.feedback.desk.suggested')}</span>`)
    expect(markup).toMatch(/role="group" aria-labelledby="[^"]+"/)
  })

  test('without a verdict nothing is marked and every answer can be used: looking, never looked, and each reason for none', () => {
    const states: Array<[Parameters<typeof detail>[0], string]> = [
      [{ look: { pending: true } }, 'The agent is looking into it. You can decide already.'],
      [{}, 'The agent has not looked into it yet.'],
      [{ look: { problem: 'no_ai_connection' } }, 'no AI provider is connected'],
      [{ look: { problem: 'cost_limit' } }, 'the limit for AI costs is reached'],
      [{ look: { problem: 'no_answer' } }, 'gave no answer that can be used'],
      [{ look: { problem: 'failed' } }, 'could not look into it this time'],
    ]
    for (const [o, words] of states) {
      const markup = box({ theme: detail(o) })
      expect(textOf(markup)).toContain(words)
      expect(buttons(markup).map((b) => [b.answer, b.tag.includes('aria-disabled="true"'), b.tag.includes('data-desk-suggested')])).toEqual([['fix', false, false], ['write', false, false], ['not_now', false, false]])
      // asking again makes no sense while it looks
      expect(markup.includes('data-desk-ask')).toBe(!o!.look?.pending)
    }
  })

  test('a question of the agent is said, and an old verdict stays while a new look fails', () => {
    const markup = box({ theme: detail({ look: { verdict: verdict({ verdict: 'not_clear', question: 'Which basket?', answer: 'write' }), problem: 'cost_limit' } }) })
    expect(textOf(markup)).toContain('It asks: Which basket?')
    expect(markup).toContain('data-desk-look-problem="cost_limit"')
  })

  test('while an answer is on its way none can be pressed again, and the page says that it waits', () => {
    const markup = box({ giving: 'write' })
    expect(buttons(markup).every((b) => b.tag.includes('aria-disabled="true"'))).toBe(true)
    expect(markup).toContain('aria-busy="true"')
    expect(textOf(markup)).toContain(en('specs.pieces.waiting'))
  })

  test('a decision takes the place of the answers: what, who, when and why, and what came of it', () => {
    const markup = box({ theme: detail({ next: { current: given({ answer: 'not_now', workItem: null, lookAgainOn: '2027-01-28', reason: `After the summer ${SCRIPT}` }) } }) })
    expect(buttons(markup)).toEqual([])
    expect(textOf(markup)).toContain(`Not now. The question comes back on Jan 28, 2027. After the summer ${SCRIPT}`)
    expect(textOf(markup)).toContain('Olivia Owner, 2 hours ago')
    expect(markup).not.toContain('<script>')
    expect(markup).toContain('data-desk-again')
    const raised = box({ theme: detail({ next: { current: given(), workItem: ITEM } }) })
    expect(raised).toContain('href="/o/acme/specs/SHOP/items/SHOP-2"')
    expect(textOf(box({ theme: detail({ next: { current: given({ decidedBy: null }) } }) }))).toContain('Somebody who is no longer here, 2 hours ago')
  })

  test('Cowork is offered only for a fix that this person may start and that nobody has begun', () => {
    const fix = (o: object, fixes: 'may' | 'ask' | 'off' = 'may') => box({ theme: detail({ next: { fix: fixes, current: given({ answer: 'fix', ...o }) } }) }).includes('data-desk-start')
    expect(fix({ workItem: { ...ITEM, status: 'backlog' } })).toBe(true)
    expect(fix({ workItem: { ...ITEM, status: 'in_progress' } })).toBe(false)
    expect(fix({ workItem: { ...ITEM, status: 'done' } })).toBe(false)
    expect(fix({ workItem: { ...ITEM, status: 'backlog' }, asked: true }, 'ask')).toBe(false)
    expect(fix({ workItem: { ...ITEM, status: 'backlog' } }, 'off')).toBe(false)
    expect(fix({ workItem: null })).toBe(false)
  })

  test('a run started here: Cowork is not offered a second time while the item still stands in the backlog', () => {
    const next = { fix: 'may' as const, current: given({ answer: 'fix', workItem: { ...ITEM, status: 'backlog' } }) }
    expect(box({ theme: detail({ next }), startedKey: ITEM.key })).not.toContain('data-desk-start')
    expect(box({ theme: detail({ next }), startedKey: 'SHOP-99' })).toContain('data-desk-start')
    // the run stopped and says why on the item: it can be started again
    expect(box({ theme: detail({ next: { ...next, current: given({ answer: 'fix', workItem: { ...ITEM, status: 'blocked' } }) } }), startedKey: ITEM.key })).toContain('data-desk-start')
    for (const [status, isIt] of [['backlog', true], ['in_progress', true], ['blocked', true], ['in_review', false], ['done', false], ['canceled', false]] as const) {
      expect({ status, isIt: isBeingBuilt(detail({ next: { current: given({ answer: 'fix', workItem: { ...ITEM, status } }) } }), ITEM.key) }).toEqual({ status, isIt })
    }
  })

  test('the item is done: the box says so, and the next press says that it is live', () => {
    const done = (o: Partial<Parameters<typeof box>[0]> = {}) => box({ theme: detail({ look: { verdict: verdict({ source: 'rule' }) }, next: { fix: 'may', current: given({ answer: 'fix', workItem: { ...ITEM, status: 'done' } }) } }), onMark: noop, ...o })
    expect(textOf(done())).toContain('SHOP-2 is done.')
    expect(textOf(done())).not.toContain('to be built now')
    expect(done()).toContain('data-desk-mark-built')
    expect(done({ canTriage: false, onMark: undefined })).not.toContain('<button')
    const works = box({ theme: detail({ next: { fix: 'may', current: given({ answer: 'fix', workItem: { ...ITEM, status: 'in_progress' } }) } }), onMark: noop })
    expect(works).not.toContain('data-desk-mark-built')
  })

  test('what only the link to the decided item says is not said beside the decision; the agent, and a problem that is back, are', () => {
    const says = (o: object, answered = true) => box({ theme: detail({ look: { verdict: verdict({ verdict: 'known_gap', ...o }) }, ...(answered ? { next: { current: given({ answer: 'fix' }) } } : {}) }) }).includes('data-desk-verdict="')
    expect(says({ source: 'rule' })).toBe(false)
    // the item that was made is a bug: "SHOP-2 repairs it and is not started yet" stood above "SHOP-2 is being built"
    expect(says({ source: 'rule', verdict: 'bug' })).toBe(false)
    expect(says({ source: 'agent', verdict: 'bug' })).toBe(true)
    expect(says({ source: 'rule', verdict: 'bug' }, false)).toBe(true)
    expect(says({ source: 'agent' })).toBe(true)
    // the agent looked while nobody had begun: how far the item is, the decision says as it is now
    const onItem = { source: 'agent', sentence: 'SHOP-2 repairs it and is not started yet.', restsOn: [{ kind: 'work_item', id: ITEM.id, label: ITEM.key, text: ITEM.title, status: 'ready', priority: 'high', type: 'bug' }] }
    expect(says(onItem)).toBe(false)
    expect(says(onItem, false)).toBe(true)
    expect(says({ ...onItem, restsOn: [{ ...onItem.restsOn[0], label: 'SHOP-9' }] })).toBe(true)
    expect(says({ source: 'rule', verdict: 'back_again' })).toBe(true)
    expect(says({ source: 'rule' }, false)).toBe(true)
  })

  test('who only reads sees the sentence and the decision, and no button; an archived theme asks nobody', () => {
    const reader = box({ canTriage: false, theme: detail({ look: { verdict: verdict() }, next: { workItem: ITEM } }) })
    expect(reader).not.toContain('<button')
    expect(textOf(reader)).toContain('Nobody has decided yet.')
    const read = box({ canTriage: false, theme: detail({ next: { current: given() } }) })
    expect(read).not.toContain('<button')
    expect(textOf(read)).toContain('SHOP-2 was raised to urgent.')
    expect(textOf(read)).not.toContain('Nobody has decided yet.')
    const archived = box({ theme: detail({ theme: { status: 'archived' } }) })
    expect(archived).not.toContain('<button')
    expect(textOf(archived)).toContain('This theme is archived. Open it again to decide.')
  })

  test('somebody decided meanwhile, or opened the question again: both are said', () => {
    expect(textOf(box({ wasDecided: true, theme: detail({ next: { current: given() } }) }))).toContain('Somebody decided while you were reading. This is what they chose.')
    expect(textOf(box({ wasDecided: true }))).toContain('Somebody opened the question again while you were reading.')
  })
})

describe('What people said', () => {
  const said = (items: ThemeReport[], o: { canTriage?: boolean; total?: number; hasMore?: boolean; saving?: string[] } = {}) =>
    render(
      <DndContext>
        <WhatPeopleSaid orgSlug="acme" projectKey="SHOP" themeId={theme(1).id} themeKey="THM-1" now={NOW} canTriage={o.canTriage ?? true} chosen={new Map()} saving={new Set(o.saving)} onChoose={noop} onMove={noop} onTakeOut={noop} onRemoveQuotes={noop} list={{ status: 'ready', items, error: null, hasMore: o.hasMore ?? false, loadingMore: false }} total={o.total ?? items.length} onMore={noop} onRetry={noop} />
      </DndContext>,
    )

  test('the words, where they came from, when, and how often; never who', () => {
    const markup = said([report(14, { source: 'application', words: ['I filled my basket on the phone.'], from: { sender: 'Form in the shop', device: 'iPhone 15', page: '/basket', version: null }, times: 38 })])
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect(text).toContain('“I filled my basket on the phone.”')
    expect(text).toContain('Form in the shop, iPhone 15, page /basket · FB-14 · 2 hours ago · 38 times')
    // EAS-3: from the message the steps go on through this list
    expect(markup).toContain('href="/o/acme/specs/SHOP/feedback/FB-14?in=THM-1"')
  })

  test('markup in the words is text; a message that goes on ends with dots; a long one is folded', () => {
    const markup = said([report(1, { words: [SCRIPT], from: { sender: `<b>${SCRIPT}`, device: null, page: null, version: null } }), report(2, { words: ['The beginning'], cut: true }), report(3, { words: ['x'.repeat(3_000)] }), report(4, { words: ['A quote', 'Another quote'], quoteIds: ['a', 'b'], quoted: true, cut: true })])
    expect(markup).not.toContain('<script>')
    expect(textOf(markup)).toContain('“The beginning…”')
    expect(textOf(markup)).toContain('“A quote”')
    expect(markup.match(/data-desk-unfold/g)).toHaveLength(1)
    expect(markup.match(/line-clamp-4/g)).toHaveLength(1)
    expect(markup).toContain('x'.repeat(3_000))
  })

  test('BTN-4: an alarm nobody said: its title without quotation marks, how often and when last; a part of it that somebody quoted stands below', () => {
    const alarm = (o: Partial<ThemeReport> = {}) => report(9, { source: 'alarm', title: 'Payment service: 38 timeouts', words: ['alarm: PaymentTimeouts'], times: 38, lastAt: '2026-12-02T11:58:00.000Z', ...o })
    const markup = said([alarm()])
    expect(textOf(markup).replace(/\s+/g, ' ')).toContain('Payment service: 38 timeouts Alarm from production · FB-9 · 38 times, last 2 minutes ago')
    expect(markup).toContain('lucide-siren')
    expect(markup).not.toContain('alarm: PaymentTimeouts')
    expect(markup).not.toContain('data-desk-words')
    expect(textOf(said([alarm({ quoted: true, quoteIds: ['q'] })]))).toContain('“alarm: PaymentTimeouts”')
    expect(said([alarm({ title: SCRIPT })])).not.toContain('<script>')
    expect(said([report(1)])).not.toContain('data-desk-alarm')
    // FDB-3: who wrote from an older version than the fix
    expect(said([report(1)])).not.toContain('data-desk-fixed-in')
    expect(textOf(said([report(1, { fixedIn: '4.12' })], { canTriage: false }))).toContain('Fixed by updating to 4.12')
  })

  test('only what stands in this theme can be moved or chosen; who only reads has nothing to change', () => {
    expect(said([report(1)])).toContain('data-desk-choose="FB-1"')
    expect(said([report(1, { inTheme: false, quoted: true, quoteIds: ['q'] })])).not.toContain('data-desk-choose')
    const reader = said([report(1)], { canTriage: false })
    expect(reader).not.toContain('data-desk-choose')
    expect(reader).not.toContain('data-desk-grip')
    expect(said([report(1)], { saving: [report(1).id] })).toContain('aria-busy="true"')
  })

  test('nobody yet, and how many are left', () => {
    expect(textOf(said([]))).toContain('No message is in this theme yet. Drag one from the list onto it')
    expect(textOf(said([], { canTriage: false }))).toContain('No message is in this theme yet.')
    expect(textOf(said([], { canTriage: false }))).not.toContain('Drag')
    expect(textOf(said([report(1)], { total: 1_400, hasMore: true }))).toContain('Show more, 1,399 left')
  })
})

describe('How often', () => {
  test('eight bars with their numbers, hidden from a screen reader, which gets the same as a table', () => {
    const markup = render(<HowOften often={{ ...often(14, [0, 1, 2, 1, 2, 2, 0, 6]), reports: 20 }} />)
    expect([...markup.matchAll(/data-desk-week="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 1, 2, 1, 2, 2, 0, 6])
    const table = textOf(/<table.*<\/table>/s.exec(markup)![0]).replace(/\s+/g, ' ')
    expect(table).toContain('People who wrote in each of the last 8 weeks Week People 7 weeks ago 0 6 weeks ago 1')
    expect(table).toContain('1 week ago 0 this week 6')
    expect(markup.indexOf('aria-hidden="true"')).toBeLessThan(markup.indexOf('data-desk-week'))
    expect(textOf(markup)).toContain('14 people in all, 20 messages')
  })
  test('a large number above a bar is short enough to stay on its line, and whole in the title and in the table', () => {
    const markup = render(<HowOften often={{ ...often(95_000, [0, 999, 1_000, 1_234, 9_960, 0, 84_201, 1_234_567]), reports: 95_000 }} />)
    expect([...markup.matchAll(/<span class="[^"]*text-caption whitespace-nowrap[^"]*">([^<]*)</g)].map((m) => m[1])).toEqual(['0', '999', '1K', '1.2K', '10K', '0', '84K', '1M'])
    expect(markup).toContain(': 1,234 people')
    expect(textOf(/<table.*<\/table>/s.exec(markup)![0])).toContain('84,201')
  })
})

describe('Connected', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, kind: 'work_item' as const, name: `SHOP-${i}`, title: `Title ${SCRIPT}`, href: i === 0 ? null : `/i/${i}`, state: i === 1 ? null : { key: 'specs.feedback.desk.connected.agreed' } }))
  test('each with its state and its link; the first six, the rest one press away; nothing says so', () => {
    const markup = render(<ConnectedView rows={rows} isLoading={false} />)
    expect(markup.match(/data-desk-connected-row/g)).toHaveLength(6)
    expect(textOf(markup)).toContain('Show all 8')
    expect(markup.match(/data-desk-connected-state/g)).toHaveLength(5)
    expect(markup).not.toContain('<script>')
    expect(textOf(render(<ConnectedView rows={[]} isLoading={false} />))).toContain('No requirement, work item or design belongs to it yet.')
    expect(textOf(render(<ConnectedView rows={[]} isLoading />))).toContain('Loading what belongs to it…')
  })
})

describe('the list at the left', () => {
  const list = (o: Partial<DeskListProps> = {}) =>
    render(
      <DndContext>
        <DeskList place={{ orgSlug: 'acme', projectKey: 'SHOP' }} themes={[]} themesProblem={null} news={{ status: 'ready', items: [], error: null, hasMore: false, loadingMore: false }} openKey={null} canTriage now={NOW} chosen={new Map()} saving={new Set()} sorts={null} onChoose={noop} onMove={noop} onDecline={noop} onMoreNews={noop} onRetry={noop} {...o} />
      </DndContext>,
    )

  test('two groups: themes with people and what covers them, and new messages with the symbol and the name of their way', () => {
    const news = [summary(1, { source: 'web_form' }), summary(2, { source: 'application' }), summary(3, { source: 'api', times: 38 }), summary(4, { source: 'member', title: SCRIPT })]
    const markup = list({ themes: [theme(1, { title: 'Baskets are lost', people: 14, peopleThisWeek: 6, cover: { kind: 'requirement' } })], openKey: 'THM-1', news: { status: 'ready', items: news, error: null, hasMore: true, loadingMore: false } })
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect(text).toContain('Themes that grow Baskets are lost 14 people, 6 this week Requirement exists New, not sorted yet')
    expect([...markup.matchAll(/data-desk-way="(\w+)"/g)].map((m) => m[1])).toEqual(['web_form', 'application', 'api', 'member'])
    expect(new Set([...markup.matchAll(/lucide-(clipboard-list|app-window|headset|user-round)/g)].map((m) => m[1])).size).toBe(4)
    expect(text).toContain('38 times')
    expect(markup).toContain('aria-current="page"')
    expect(markup).not.toContain('<script>')
    expect(markup).toContain('data-desk-news-more')
  })

  test('BTN-4: an alarm has a siren, how often it came and when last, and the line of the last hour; one that is over says so', () => {
    const lastHour = [0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 12, 6]
    const alarm = (n: number, o: Partial<FeedbackSummary>) => summary(n, { source: 'alarm', title: 'Payment service: 38 timeouts in 10 minutes', alarm: { state: 'firing', lastHour }, times: 38, lastAt: '2026-12-02T11:58:00.000Z', ...o })
    const row = (o: Partial<FeedbackSummary>) => {
      const markup = list({ news: { status: 'ready', items: [alarm(1, o)], error: null, hasMore: false, loadingMore: false } })
      return { markup, text: textOf(/data-desk-way="alarm".*?<\/span>/s.exec(markup)![0].replace(/^[^>]*>/, '')).replace(/\s+/g, ' ').trim() }
    }
    const first = row({})
    expect(first.markup).toContain('lucide-siren')
    expect(textOf(first.markup)).toContain('Payment service: 38 timeouts in 10 minutes')
    expect(first.text).toBe('Alarm from production, 38 times, last 2 minutes ago')
    expect(first.markup).toMatch(/<svg[^>]*role="img"[^>]*aria-label="38 times in the last hour"[^>]*data-alarm-hour="38"/)
    // the numbers are not told twice
    expect(first.markup).not.toContain('38 times</')
    expect(row({ times: 1, alarm: { state: 'firing', lastHour: [...lastHour.slice(0, 9), 1, 0, 0] }, lastAt: '2026-12-02T11:48:00.000Z' }).text).toBe('Alarm from production, 12 minutes ago')
    expect(row({ lastAt: '2026-12-02T11:59:50.000Z' }).text).toBe('Alarm from production, 38 times, last just now')
    const over = row({ times: 1_200, alarm: { state: 'resolved', lastHour: Array(12).fill(0) }, lastAt: '2026-12-01T10:00:00.000Z' })
    expect(over.text).toBe('Alarm from production, over, 1,200 times, last yesterday')
    expect(over.markup).not.toContain('data-alarm-hour')
    expect(row({ title: SCRIPT }).markup).not.toContain('<script>')
  })

  test('the first themes, and the open one is never hidden', () => {
    const themes = Array.from({ length: THEMES_SHOWN + 3 }, (_, i) => theme(i + 1, { people: 100 - i }))
    expect(list({ themes }).match(/data-desk-theme="/g)).toHaveLength(THEMES_SHOWN)
    expect(textOf(list({ themes }))).toContain(`Show all ${THEMES_SHOWN + 3} themes`)
    expect(list({ themes, openKey: `THM-${THEMES_SHOWN + 3}` }).match(/data-desk-theme="/g)).toHaveLength(THEMES_SHOWN + 3)
  })

  test('nothing in a group, a list that did not come, and whether the agent sorts', () => {
    expect(textOf(list())).toContain('No theme yet.')
    // themes there are, and none of them waits: "No theme yet" would be wrong
    const over = textOf(list({ themes: [theme(1, { status: 'archived' }), theme(2, { status: 'shipped', peopleThisWeek: 0 })] }))
    expect(over).toContain('No theme waits for a decision.')
    expect(over).not.toContain('No theme yet.')
    expect(textOf(list())).toContain('Everything is sorted.')
    expect(list({ themes: null, themesProblem: { key: 'specs.common.error' } as never })).toContain('data-feedback-problem')
    for (const [sorts, word] of [['on', 'On'], ['paused', 'Paused'], ['off', 'Off']] as const) expect(textOf(list({ sorts })).replace(/\s+/g, ' ')).toContain(`The agent sorts new items at once ${word}`)
    expect(list()).not.toContain('data-desk-sorts')
  })

  test('proposals of the agent that wait for a yes stand in the place of On, and lead to them', () => {
    const waiting = list({ sorts: 'on', sortsWaiting: 3 })
    expect(textOf(waiting).replace(/\s+/g, ' ')).toContain('The agent sorts new items at once 3 proposals wait')
    expect(waiting).toContain('href="/o/acme/specs/SHOP/automations/runs?of=waited"')
    expect(textOf(list({ sorts: 'paused', sortsWaiting: 1 })).replace(/\s+/g, ' ')).toContain('1 proposal waits')
    const none = list({ sorts: 'on', sortsWaiting: 0 })
    expect(none).toContain('href="/o/acme/specs/SHOP/automations"')
    expect(none).not.toContain('data-desk-sorts-waiting')
  })

  test('who only reads has no boxes and no menus', () => {
    const markup = list({ canTriage: false, news: { status: 'ready', items: [summary(1)], error: null, hasMore: false, loadingMore: false } })
    expect(markup).not.toContain('type="checkbox"')
    expect(markup).not.toContain('<button')
  })
})

test('the window that starts a run names the work item and quotes two of those who wrote, as text (QAL-1)', () => {
  const markup = render(<RunLead title="The basket shows <b>two</b>" said={['The lamp is there <i>twice</i>.', 'I had one pair of socks.', 'A third one.']} />)
  expect(textOf(markup)).toBe('The basket shows <b>two</b> “The lamp is there <i>twice</i>.” “I had one pair of socks.”')
  expect(markup).toContain('data-run-lead="2"')
  expect(textOf(render(<RunLead title="Alone" said={[]} />))).toBe('Alone')
})

describe('moving, and the history', () => {
  const moved: Movable = { id: uuid('fb00', 1), key: 'FB-1', title: 'Item 1', updatedAt: T0, themeId: null, status: 'new' }
  const notice = (result: Partial<NonNullable<Moves['result']>>) => render(<MoveNotice moves={{ saving: new Set(), result: { moved: 0, conflicts: 0, failed: 0, to: null, what: 'moved', problem: null, undo: [], ...result }, move: async () => null, decline: async () => null, close: async () => null, tell: noop, undo: async () => null, dismiss: noop }} />)

  test('what became of it, with a way back once', () => {
    expect(textOf(notice({ moved: 2, to: { id: 'T', key: 'THM-3' }, undo: [moved, moved] }))).toContain('2 messages moved into THM-3.')
    expect(textOf(notice({ moved: 1, undo: [moved] }))).toContain('1 message taken out of its theme. It waits to be sorted again.')
    expect(textOf(notice({ moved: 1, what: 'declined', undo: [moved] }))).toContain('1 message declined.')
    expect(notice({ moved: 1, undo: [moved] })).toContain('data-desk-undo')
    expect(notice({ moved: 1, what: 'undone', undo: [moved] })).not.toContain('data-desk-undo')
    const mixed = notice({ moved: 1, conflicts: 2, failed: 1, to: { id: 'T', key: 'THM-3' }, undo: [moved] })
    expect(textOf(mixed)).toContain('1 message moved into THM-3. 2 messages changed meanwhile and stay as they are. 1 message could not be moved. Try again.')
    expect(notice({ conflicts: 1 })).not.toContain('data-desk-undo')
  })

  test('where it can go: every theme but its own and archived ones, a new one, and out only when it is in one', () => {
    const choices = (items: Movable[]) => {
      const { growing, others, canLeave } = moveChoices(items, [theme(1), theme(2, { status: 'shipped' }), theme(3, { status: 'archived' })])
      return [growing.map((x) => x.key), others.map((x) => x.key), canLeave]
    }
    expect(choices([moved])).toEqual([['THM-1'], ['THM-2'], false])
    expect(choices([{ ...moved, themeId: theme(1).id }])).toEqual([[], ['THM-2'], true])
    expect(choices([moved, { ...moved, id: 'x', themeId: theme(1).id }])).toEqual([['THM-1'], ['THM-2'], true])
  })

  test('the history: decisions with who and when, what the agent said, a day that came, and nothing yet', () => {
    const markup = render(<HistoryList entries={historyOf([given({ id: 'g', answer: 'not_now', workItem: null, reason: 'Later', lookAgainOn: '2026-12-01', returned: true, endedAt: T0 })], [verdict({ id: 'v', source: 'rule', madeAt: '2026-12-01T10:00:00.000Z' }), verdict({ id: 'w', madeAt: '2026-11-30T10:00:00.000Z' })])} orgSlug="acme" projectKey="SHOP" />)
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect([...markup.matchAll(/data-desk-history-row="(\w+)"/g)].map((m) => m[1])).toEqual(['not_now', 'known_gap', 'known_gap'])
    expect(text).toContain('Later The day came, and the question was asked again. Olivia Owner, Dec 2, 2026')
    expect(text).toContain('Found without the agent, Dec 1, 2026')
    expect(text).toContain('The agent, Nov 30, 2026')
    expect(textOf(render(<HistoryList entries={[]} orgSlug="acme" projectKey="SHOP" />))).toContain('Nothing was decided yet')
    // QAL (#1865): older ones that were not read are not kept quiet
    expect(markup).not.toContain('data-desk-history-newest')
    const part = historyOf([given({ id: 'g' })], [verdict({ id: 'v' })])
    expect(textOf(render(<HistoryList entries={part} orgSlug="acme" projectKey="SHOP" isPart />))).toContain('The newest 2 are listed.')
  })
})
