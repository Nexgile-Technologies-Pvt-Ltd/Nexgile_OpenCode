/** MCH-2: where a thread will work, on the cards that offer threads. Its own process: it replaces a module. */
import { expect, mock, test } from 'bun:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { CardDecision, PlanCard, SuggestedThreadsCard } from '@nexgile/shared/threads/cards'
import type { ThreadMachinesOffer, ThreadWorksOn } from '@nexgile/shared/threads/machines'

// The themes are files that only the build finds
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { PlanCardView, SuggestedThreadsCardView } = await import('../ProjectChatCards')
const { ThreadMachinesContext } = await import('../ThreadOwnMachine')

setupI18n()
const offer: ThreadMachinesOffer = { max: 3, sizes: [{ size: 'small', cpus: 1, memoryMiB: 2048 }, { size: 'medium', cpus: 2, memoryMiB: 4096 }], ownSize: 'medium' }
const at = '2026-12-31T08:00:00.000Z'
const threads = (worksOn?: ThreadWorksOn, mode?: string) => [{ key: 'a', title: 'Voucher', task: 'Repair it.', ...(worksOn ? { worksOn } : {}), ...(mode ? { mode } : {}) }]
const suggested = (...of: Parameters<typeof threads>): SuggestedThreadsCard => ({ id: 'c1', at, kind: 'suggested_threads', threads: threads(...of) })
const plan = (...of: Parameters<typeof threads>): PlanCard => ({ id: 'c1', at, kind: 'plan_card', summary: '', threads: threads(...of) })
function draw(card: SuggestedThreadsCard | PlanCard, { decisions = [], hasMachines = true }: { decisions?: CardDecision[]; hasMachines?: boolean } = {}): string {
  const View = (card.kind === 'plan_card' ? PlanCardView : SuggestedThreadsCardView) as unknown as ComponentType<Record<string, unknown>>
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(ThreadMachinesContext.Provider, { value: hasMachines ? { offer, worksOn: { own: false } } : null },
    createElement(View, { card, decisions, threads: new Map(), onAction: async () => true }))))
}
const words = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()

test('each suggested thread has its choice, also the one of the coordinator, until it started', () => {
  expect(words(draw(suggested({ own: true, size: 'small' })))).toContain('Repair it. A machine of its own, Small')
  expect(words(draw(suggested()))).toContain("Repair it. This workspace's machine")
  const started = [{ id: 'd', at, kind: 'decision', cardId: 'c1', action: 'start', itemKey: 'a', threadIds: ['thr_1'] }] as unknown as CardDecision[]
  const dismissed = [{ id: 'd', at, kind: 'decision', cardId: 'c1', action: 'dismiss' }] as unknown as CardDecision[]
  for (const decisions of [started, dismissed]) expect(draw(suggested(), { decisions })).not.toContain('card-works-on')
})

test('a plan says it where somebody chose it', () => {
  expect(words(draw(plan({ own: true })))).toContain('Repair it. A machine of its own, Medium')
  expect(draw(plan())).not.toContain('card-works-on')
})

test('one that only answers has no choice; without machines for threads both cards are as before', () => {
  expect(draw(suggested(undefined, 'chat'))).not.toContain('card-works-on')
  for (const card of [plan({ own: true }), suggested({ own: true })]) expect(draw(card, { hasMachines: false })).not.toContain('machine')
})
