/** PRQ-10: a stack of pull requests in the chat, in the Threads panel and on a pull request's card: what it shows, and who may do what with it. */
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CLOUD_RIGHTS, type CloudRight } from '@nexgile/shared/protocol/cloud-rights'
import type { PlanCard } from '@nexgile/shared/threads/cards'
import { stackByPart, stackHold, stackPlaces, type StackNews } from '@nexgile/shared/threads/stacks'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createTestHost } from '../../../../host/test'

// mock-module-hygiene: the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob)
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { TooltipProvider } = await import('@nexgile/ui')
const { PlanCardView } = await import('../ProjectChatCards')
const { StackNewsLine, StackPlaceLine, StackStartedCard, StackView } = await import('../StackCard')
const { PrCard } = await import('../ThreadPrControls')

const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const before = (globalThis as { window?: unknown }).window
let offered: string[]
beforeEach(() => {
  offered = ['threads:stackAction', 'threads:getPrText']
  ;(globalThis as { window?: unknown }).window = { electronAPI: { isChannelAvailable: (channel: string) => offered.includes(channel) } }
})
afterEach(resetAppHostForTests)
afterAll(() => { (globalThis as { window?: unknown }).window = before })

type Who = { access?: 'owner' | 'editor' | 'viewer'; rights?: readonly CloudRight[] }
function seen(node: React.ReactNode, { access = 'editor', rights }: Who = {}): string {
  resetAppHostForTests()
  installAppHost(createTestHost({ workspaceAccess: access, ...(rights ? { workspaceRights: rights } : {}) }))
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><TooltipProvider>{node}</TooltipProvider></I18nextProvider>)
}
/** The words of a page, without what only somebody who listens hears twice. */
const words = (html: string) => html.replace(/<span class="sr-only">.*?<\/span>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

const at = '2027-01-01T08:00:00.000Z'
const part = (id: string, number: number | undefined, more: Record<string, unknown> = {}, pr: Record<string, unknown> = {}): ThreadRecord => ({
  id, title: `Part ${id}`, task: 'x', state: 'idle', createdAt: at, branch: `threads/${id}`, base: 'origin/main', ...more,
  ...(number ? { pr: { number, state: 'open', url: `https://github.com/acme/shop/pull/${number}`, checks: 'passing', review: 'none', mergeable: 'mergeable', ...pr } } : {}),
}) as unknown as ThreadRecord
const picture = () => [
  part('a', 220, { title: 'Table for open baskets', stack: { size: { added: 210, removed: 0 } } }, { state: 'merged' }),
  part('b', 221, { title: 'Route that reads and writes them', stack: { on: 'a', landed: { base: 'origin/main', how: 'squash', at }, size: { added: 340, removed: 25 } } }),
  part('c', 222, { title: 'The new page', stack: { on: 'b', size: { added: 610, removed: 190 } } }),
]
const view = (threads: ThreadRecord[], more: Partial<React.ComponentProps<typeof StackView>> = {}) =>
  <StackView parts={threads} state={{ threads, stacks: true }} workspaceId="ws" projectSlug="p" onOpen={() => {}} {...more} />

describe('a stack that stands', () => {
  test('shows the parts as on the picture of the issue', () => {
    const html = seen(view(picture(), { onChange: () => {} }))
    expect(words(html)).toBe('|A stack of 3|each stands on the one before|1|Table for open baskets|Merged|#220|·|+210 −0|2|Route that reads and writes them|Ready to merge|#221|·|+340 −25|3|The new page|Waits for 2|#222|·|+610 −190|Merge stack from below|Change the plan|')
    expect(html).toContain('340 lines added, 25 removed')
  })

  test.each([
    [{ access: 'viewer' }, []],
    [{ access: 'editor' }, ['stack-merge']],
    [{ access: 'owner' }, ['stack-merge']],
    [{ rights: CLOUD_RIGHTS }, ['stack-merge']],
    [{ rights: ['cowork.merge'] }, ['stack-merge']],
    [{ rights: CLOUD_RIGHTS.filter(right => right !== 'cowork.merge') }, []],
    [{ rights: [] }, []],
  ] as Array<[Who, string[]]>)('%j may merge it: %j', (who, marks) => {
    expect([...seen(view(picture()), who).matchAll(/data-testid="(stack-(?:merge|stop-merging|change))"/g)].map(match => match[1]!)).toEqual(marks)
  })

  test('while it is merged, whoever may start work or merge can stop that, and nobody starts it twice', () => {
    const threads = picture()
    for (const th of threads.slice(1)) th.pr!.mergeWhenReady = true
    expect(seen(view(threads))).toContain('data-testid="stack-merging"')
    for (const [who, may] of [[{}, true], [{ access: 'viewer' }, false], [{ rights: ['cowork.threads.start'] }, true], [{ rights: ['cowork.merge'] }, true], [{ rights: ['cowork.approve'] }, false]] as Array<[Who, boolean]>) {
      const html = seen(view(threads), who)
      expect([who, html.includes('data-testid="stack-stop-merging"'), html.includes('data-testid="stack-merge"')]).toEqual([who, may, false])
    }
  })

  test('has no button where stacks are off, with an engine from before, or in a window that only looks', () => {
    for (const state of [{ threads: picture() }, { threads: picture(), stacks: true, runningElsewhere: true }]) expect(seen(view(picture(), { state }))).not.toContain('data-testid="stack-merge"')
    offered = []
    expect(seen(view(picture()))).not.toContain('data-testid="stack-merge"')
    // nothing left to merge
    const done = picture()
    for (const th of done) th.pr!.state = 'merged'
    expect(seen(view(done, { onChange: () => {} }))).not.toMatch(/data-testid="stack-(?:merge|change)"/)
  })

  test('says what stands in the way, and asks about a part whose ground was closed', () => {
    const threads = [
      part('a', 1, {}, { state: 'closed' }),
      part('b', 2, { stack: { on: 'a' } }),
      part('c', 3, { stack: { on: 'b', conflict: { commit: 'x', onto: 'y', files: ['src/a.ts', 'b.md'], at } } }),
      part('d', 4, { stack: { on: 'c', elsewhere: 'release/2' } }),
      part('e', 5, { stack: { on: 'd', isEmpty: true } }),
      part('f', 6, { stack: { on: 'd', problem: 'The host did not answer' } }),
    ]
    const html = seen(view(threads.slice(0, 5)))
    for (const text of ['Closed', '1 was closed', 'Conflict', 'src/a.ts, b.md', 'Goes elsewhere', 'release/2', 'Nothing left', 'Take its change along', 'Go on without it']) expect(html).toContain(text)
    expect(seen(view(threads.slice(0, 5)), { access: 'viewer' })).not.toContain('stack-ways')
    expect(seen(view(threads.slice(0, 5)), { rights: ['cowork.merge'] })).not.toContain('stack-ways')
    expect(seen(view(threads.filter(th => th.id !== 'e')))).toContain('The host did not answer')
  })

  test('a title is only words', () => {
    const html = seen(view([part('a', 1, { title: '<b>Fix</b> <img src=x onerror=alert(1)>' }), part('b', undefined, { title: 'קוד 😀 äöü', stack: { on: 'a' } })]))
    expect(html).not.toMatch(/<(?:b|img)\b/)
    expect(html).toContain('קוד 😀 äöü')
    expect(html).toContain('No pull request yet')
  })
})

describe('its card', () => {
  const planned = { kind: 'plan_card', id: 'c1', at, summary: 'The new checkout', stack: {}, threads: [{ key: 'a', title: 'Table', task: 'Add it', files: ['a.ts', 'b.ts#1', 'b.ts#3'], size: { added: 7, removed: 1 } }, { key: 'b', title: 'Route', task: 'Use it', waitsFor: ['a'] }] } as unknown as PlanCard
  const card = (decisions: Array<Record<string, unknown>> = [], who: Who = {}) => seen(<PlanCardView card={planned} decisions={decisions.map((d, i) => ({ kind: 'decision', id: `d${i}`, cardId: 'c1', at, ...d })) as never} threads={new Map()} onAction={async () => true} />, who)
  test('before the start: the parts in order, and Start, Edit and Dismiss', () => {
    const text = words(card())
    expect(text).toContain('|A stack of 2|each stands on the one before|The new checkout|1|Table|2 files|·|+7 −1|Add it|2|Route|Use it|Start|Edit|Dismiss|')
    // "each stands on the one before" says what it waits for
    expect(text).not.toContain('Waits for')
    for (const needs of ['cowork.threads.start', 'cowork.approve'] as const) expect(words(card([], { rights: CLOUD_RIGHTS.filter(right => right !== needs) }))).not.toContain('|Start|')
  })
  test('an order that a person left shows again after a reload, without what only the card says', () => {
    const text = words(card([{ action: 'edit_plan', threads: [{ key: 'b', title: 'Route first', task: 'Use it', files: ['stolen.ts'] }, { key: 'a', title: 'Table', task: 'Add it' }] }]))
    expect(text).toContain('|1|Route first|Use it|2|Table|2 files|')
    expect(text).toContain('Edited by you.')
  })
  test('after the start: the stack as it stands now; and a word when its threads are gone', () => {
    const started = (parts: ThreadRecord[]) => seen(<StackStartedCard card={{ ...planned, stack: { source: { branch: 'big', base: 'main', commit: 'c', from: 'f', tree: 't', files: 40, size: { added: 900, removed: 80 } } } } as PlanCard} parts={parts} state={{ threads: parts, stacks: true }} workspaceId="ws" projectSlug="p" onOpen={() => {}} onChange={() => {}} />)
    expect(words(started(picture()))).toContain('|A stack of 3|')
    expect(started(picture())).toContain('exactly that branch')
    expect(started([])).toContain('not there any more')
  })
})

describe('on the card of a pull request, and on a row of the panel', () => {
  const prCard = (id: string, threads: ThreadRecord[], stacks = true) => {
    const thread = threads.find(th => th.id === id)!
    return seen(<PrCard entry={{ kind: 'pr_card', id: 'e', at, threadId: id, number: thread.pr!.number, url: thread.pr!.url } as Extract<ProjectChatEntry, { kind: 'pr_card' }>} thread={thread} stack={stackByPart(threads).get(id)} hold={thread.stack && stacks ? stackHold(thread, threads) : undefined} workspaceId="ws" projectSlug="p" onOpen={() => {}} onAction={() => {}} />)
  }
  test('it names its place with the others to open, and a part that waits has no Merge it', () => {
    const threads = picture()
    expect(words(prCard('b', threads))).toContain('|Part 2 of 3:|#220|→|#221|→|#222|')
    expect(prCard('b', threads)).toMatch(/aria-current="true">#221</)
    expect(prCard('b', threads)).toContain('data-pr-action="merge_it"')
    const waits = prCard('c', threads)
    expect(waits).toContain('It can be merged after #221, which it stands on.')
    expect(waits).not.toContain('data-pr-action="merge_it"')
    // as before without the switch, and for a thread that is in no stack
    expect(prCard('c', threads, false)).toContain('data-pr-action="merge_it"')
    expect(prCard('a', [part('a', 9)])).not.toContain('pr-card-stack')
  })
  test('a row says which part it is and what it waits for', () => {
    const places = stackPlaces(picture())
    expect(words(seen(<StackPlaceLine row={places.get('c')} />))).toBe('|Part 3 of 3 · Waits for 2|')
    expect(seen(<StackPlaceLine row={undefined} />)).toBe('')
  })
})

describe('the lines in the chat', () => {
  const line = (stack: StackNews, thread?: ThreadRecord, who: Who = {}) => seen(<StackNewsLine entry={{ kind: 'event', id: 'e', at, event: 'stack', threadId: 'b', stack } as Extract<ProjectChatEntry, { kind: 'event' }>} news={stack} thread={thread} actions={{ workspaceId: 'ws', projectSlug: 'p', isOffered: true }} />, who)
  test('each says what happened', () => {
    const news: StackNews[] = [
      { what: 'moved', how: 'merge' }, { what: 'moved', how: 'squash' }, { what: 'moved', how: 'rebase' }, { what: 'updated', count: 1 }, { what: 'updated', count: 2 }, { what: 'conflict', onto: undefined, files: ['a.ts'] }, { what: 'conflict', onto: 'main', files: ['a.ts'] }, { what: 'closed_below' },
      { what: 'empty' }, { what: 'elsewhere' }, { what: 'reopened' }, { what: 'let_go', how: 'along' }, { what: 'let_go', how: 'without' }, { what: 'merging', count: 2 }, { what: 'merge_stopped' },
    ]
    const lines = news.map(one => words(line({ request: '#221', below: '#220', onto: 'main', ...one })))
    expect(new Set(lines).size).toBe(news.length)
    for (const text of lines) expect(text).not.toMatch(/threads\.stack|undefined|\{\{/)
    expect(lines[1]).toBe('|#220 was merged with a squash. #221 was moved onto |main|. Its difference shows only its own change.|')
  })
  test('the question about a closed part stands there until it is answered', () => {
    const news: StackNews = { what: 'closed_below', request: '#221', below: '#220' }
    expect(line(news, part('b', 221, { stack: { on: 'a' } }))).toContain('stack-ways')
    expect(line(news, part('b', 221, { stack: { on: 'a', landed: { base: 'origin/main', how: 'without', at } } }))).not.toContain('stack-ways')
    expect(line(news, part('b', 221, { stack: { on: 'a' } }), { access: 'viewer' })).not.toContain('stack-ways')
    expect(line(news)).not.toContain('stack-ways')
  })
})
