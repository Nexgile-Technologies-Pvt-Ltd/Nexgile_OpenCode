/**
 * MCH-2: what the pages of a workstream say of the machines that its threads have for themselves: on a thread's card, in its pane and in
 * the settings (the cards that offer threads: cards-works-on.isolated.ts). A workspace whose platform has no such machines shows none of it.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadMachinesOffer, ThreadWorksOn as WorksOn } from '@nexgile/shared/threads/machines'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { threadStateLabelKey, threadStateLabelValues } from '@nexgile/shared/threads/waits'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createConsoleLogger } from '../../../../host/console'
import { createTestHost } from '../../../../host/test'
import type { WorkspaceAccess } from '../../../../host/types'
import { LooksOnly, NoStartRight } from '../../../NoStartRight'
import { ThreadAppLine, ThreadAppsContext } from '../ThreadApp'
import { ThreadCardChecks } from '../ThreadChecks'
import { forHowLong, lastLines, ThreadMachineLine, ThreadMachinesContext, ThreadMemoryLine, ThreadMemoryNotes, ThreadRunsApp, ThreadWorksOn, ThreadsWorkOnSetting, worksOnOptions } from '../ThreadOwnMachine'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window

const offer: ThreadMachinesOffer = { max: 3, sizes: [{ size: 'small', cpus: 1, memoryMiB: 2048 }, { size: 'medium', cpus: 2, memoryMiB: 4096 }], ownSize: 'medium' }
const here: WorksOn = { own: false }
function draw(element: React.ReactElement, { access = 'editor', machines = { offer, worksOn: here } as React.ContextType<typeof ThreadMachinesContext> }: { access?: WorkspaceAccess; machines?: React.ContextType<typeof ThreadMachinesContext> } = {}): string {
  resetAppHostForTests()
  const test = createTestHost({ logger: quiet })
  g.window = { electronAPI: test.api }
  installAppHost({ ...test, workspaceAccess: access, minRoleOf: channel => (channel.startsWith('threads:') ? 'editor' : 'viewer') })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadMachinesContext.Provider value={machines}>{element}</ThreadMachinesContext.Provider></I18nextProvider>)
}
/** The words of a page, without its marks. */
const words = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000 - 5_000).toISOString()
const machine = (more: Partial<NonNullable<ThreadRecord['machine']>> = {}): ThreadRecord['machine'] => ({ at: ago(3), size: 'medium', id: 'm1', since: ago(2), ...more })
const thread = (over: Partial<ThreadRecord> = {}) => ({ id: 'thr_1', title: 'Voucher', task: 'Repair it.', isolation: 'worktree', sessionId: 'chat-1', running: true, createdAt: ago(5), waitsFor: [], doneWhen: [], labels: [], machine: machine(), ...over }) as unknown as ThreadRecord
const withApp = (element: React.ReactElement, output = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n') => (
  <ThreadAppsContext.Provider value={{ available: true, apps: new Map([['thr_1', { threadId: 'thr_1', running: true, port: 3000, output, exitCode: null } as never]]), reload: () => {}, workspaceId: 'w', projectSlug: 'p' }}>{element}</ThreadAppsContext.Provider>
)
const notStarted = (over: Partial<ThreadRecord> = {}) => thread({ sessionId: undefined, running: false, machine: undefined, ...over })

describe('the machine on the card of a thread', () => {
  const line = (record: ThreadRecord) => words(draw(<ThreadMachineLine thread={record} />))
  test('one that works: its size, the port of its app, and for how long', () => {
    expect(words(draw(withApp(<ThreadMachineLine thread={thread()} />)))).toBe('Medium · its own port 3000 · 2 min')
    expect(line(thread())).toBe('Medium · its own machine · 2 min')
    // It reported: how long it was there says nothing any more, its pull request does
    expect(line(thread({ running: false, pr: { number: 216, url: 'https://git.test/pull/216', state: 'open' } as never }))).toBe('Medium · its own machine · pull request #216')
  })
  test('one that starts, sleeps, is gone, or did not start', () => {
    expect(line(thread({ machine: machine({ since: undefined, id: undefined }) }))).toBe('Medium · its machine starts')
    expect(line(thread({ running: false, machine: machine({ asleep: true }) }))).toBe('Medium · its machine sleeps')
    expect(line(thread({ running: false, resolvedAt: ago(1), machine: machine({ asleep: true, id: undefined }), pr: { number: 216, url: 'https://git.test/pull/216', state: 'merged' } as never }))).toBe('Medium · machine deleted · pull request #216')
    const failed = draw(<ThreadMachineLine thread={thread({ running: false, machine: machine({ problem: { code: 'copy_failed', at: ago(1) } }) })} />)
    expect(words(failed)).toBe('Medium · its machine did not start')
    expect(failed).toContain('text-destructive')
  })
  test('one that waits: how many work, and its place in the badge', () => {
    const waits = notStarted({ machine: { at: ago(1), size: 'medium', id: 'm1', line: { place: 1, running: 3, max: 3 } } })
    expect(line(waits)).toBe('3 of 3 machines work')
    expect(line({ ...waits, machine: { ...waits.machine!, line: { place: 2, running: 9, max: null } } })).toBe('All machines work')
    const badge = (record: ThreadRecord) => i18n.t(threadStateLabelKey(record), threadStateLabelValues(record))
    expect([waits, notStarted({ machine: { at: ago(1) } }), notStarted(), thread()].map(badge)).toEqual(['Waits for a machine, place 1', 'Its machine starts', 'Queued', 'Working'])
    // One that is somewhere already waits with a message, and its badge says how it stands
    expect(line(thread({ running: false, machine: machine({ asleep: true, wakes: true, line: { place: 2, running: 3, max: 3 } }) }))).toBe('Waits for a machine, place 2 · 3 of 3 machines work')
  })
  test('a thread on the workspace’s machine has no such line', () => {
    expect(draw(<ThreadMachineLine thread={thread({ machine: undefined })} />)).toBe('')
  })
  test('its app: the port is in the line of its machine, and not said twice', () => {
    expect(words(draw(withApp(<ThreadAppLine thread={thread()} />)))).toStartWith('App running Open Stop')
    expect(words(draw(withApp(<ThreadAppLine thread={thread({ machine: undefined })} />)))).toStartWith('App running on port 3000 Open Stop')
  })
  test('the time is in one unit', () => {
    expect([59_000, 60_000, 59 * 60_000, 61 * 60_000, 47 * 3_600_000, 50 * 3_600_000, Number.NaN].map(ms => forHowLong(ms, 'en'))).toEqual([undefined, '1 min', '59 min', '1 hr', '47 hr', '2 days', undefined])
  })
})

describe('its app in the pane', () => {
  test('with its port, Open, and the last lines that it said on a dark ground', () => {
    const markup = draw(withApp(<ThreadRunsApp thread={thread()} />))
    expect(words(markup)).toBe('Runs the app Port 3000 Open two three four five six seven')
    expect(markup).toContain('class="dark')
    expect(markup).toContain('tabindex="0"')
  })
  test('is not there without output, for one that is over, on the workspace’s machine, or whose app stopped', () => {
    expect(words(draw(withApp(<ThreadRunsApp thread={thread()} />, '')))).toBe('Runs the app Port 3000 Open')
    expect(draw(withApp(<ThreadRunsApp thread={thread({ resolvedAt: ago(1) })} />))).toBe('')
    expect(draw(withApp(<ThreadRunsApp thread={thread({ machine: undefined })} />))).toBe('')
    expect(draw(<ThreadRunsApp thread={thread()} />)).toBe('')
  })
  test('the last lines are whole', () => {
    expect(lastLines('a\nb\n\nc\n\n', 2)).toBe('\nc')
    expect(lastLines('', 5)).toBe('')
  })
})

describe('where a thread will work', () => {
  const choose = (record: ThreadRecord, options?: Parameters<typeof draw>[1]) => words(draw(<ThreadWorksOn thread={record} workspaceId="w" projectSlug="p" />, options))
  test('is chosen in its pane until it starts, and shows what the workstream says until then', () => {
    expect(choose(notStarted())).toBe("Works on This workspace's machine")
    expect(choose(notStarted(), { machines: { offer, worksOn: { own: true } } })).toBe('Works on A machine of its own, Medium')
    expect(choose(notStarted({ worksOn: { own: true, size: 'small' } }))).toBe('Works on A machine of its own, Small')
    expect(choose(notStarted({ worksOn: here }), { machines: { offer, worksOn: { own: true } } })).toBe("Works on This workspace's machine")
    for (const no of [thread(), notStarted({ resolvedAt: ago(1) }), notStarted({ mode: 'chat' }), notStarted({ movedFromChat: 'c' } as never)]) expect(choose(no)).toBe('')
  })
  test('one that waits for its machine may still work here', () => {
    const waits = notStarted({ machine: { at: ago(1), line: { place: 1, running: 3, max: 3 } } })
    expect(choose(waits)).toBe("Use this workspace's machine")
    // Also when the platform has no machines for threads any more
    expect(choose(waits, { machines: null })).toBe("Use this workspace's machine")
  })
  test('a viewer changes nothing, and without machines for threads there is nothing to choose', () => {
    expect(choose(notStarted(), { access: 'viewer' })).toBe('')
    expect(choose(notStarted({ machine: { at: ago(1) } }), { access: 'viewer' })).toBe('')
    expect(choose(notStarted(), { machines: null })).toBe('')
  })
  test('the choices say what a machine has; a size that the plan lost stays the one that is chosen', () => {
    const t = i18n.t.bind(i18n)
    expect(worksOnOptions(offer, here, t as never)).toEqual([
      { value: 'workspace', label: "This workspace's machine", description: 'Together with the chats and the other threads' },
      { value: 'small', label: 'A machine of its own, Small', description: '1 processor, 2 GB of memory' },
      { value: 'medium', label: 'A machine of its own, Medium', description: '2 processors, 4 GB of memory' },
    ])
    expect(worksOnOptions(offer, { own: true, size: 'large' }, t as never).at(-1)).toEqual({ value: 'large', label: 'A machine of its own, Large', description: 'Your plan does not have this size any more' })
  })
})

describe('what it wants to remember', () => {
  const notes = [{ id: 'n1', at: ago(1), heading: '', text: 'The tests need Redis.' }, { id: 'n2', at: ago(1), heading: '', text: 'Port 3000 is the shop.' }]
  test('a person answers each note in the pane, and the card says how many wait', () => {
    const markup = words(draw(<ThreadMemoryNotes thread={thread({ wantsToRemember: notes })} workspaceId="w" projectSlug="p" />))
    expect(markup).toBe('This thread wants to remember The tests need Redis. Remember Dismiss Port 3000 is the shop. Remember Dismiss')
    expect(words(draw(<ThreadMemoryLine thread={thread({ wantsToRemember: notes })} onOpen={() => {}} />))).toBe('2 notes for the memory wait for you')
    expect(words(draw(<ThreadMemoryLine thread={thread({ wantsToRemember: notes.slice(1) })} onOpen={() => {}} />))).toBe('1 note for the memory waits for you')
  })
  test('a viewer reads them', () => {
    expect(words(draw(<ThreadMemoryNotes thread={thread({ wantsToRemember: notes })} workspaceId="w" projectSlug="p" />, { access: 'viewer' }))).toBe('This thread wants to remember The tests need Redis. Port 3000 is the shop.')
    expect(draw(<><ThreadMemoryNotes thread={thread()} workspaceId="w" projectSlug="p" /><ThreadMemoryLine thread={thread()} onOpen={() => {}} /></>)).toBe('')
  })
})

describe('Threads work on, in the settings', () => {
  const setting = (machines: ThreadMachinesOffer | undefined, value: WorksOn) => words(draw(<ThreadsWorkOnSetting machines={machines} value={value} onSave={async () => true} />))
  test('says what a machine of its own is, and with one how many may work', () => {
    expect(setting(offer, here)).toStartWith("Threads work on This workspace's machine A thread on a machine of its own starts with a copy")
    expect(setting(offer, { own: true, size: 'small' })).toContain('A machine of its own, Small Your plan lets 3 machines work at once, all workspaces together.')
    expect(setting({ ...offer, max: null }, { own: true })).not.toContain('Your plan lets')
  })
  test('is not there without machines for threads, unless the workstream asks for one: then it says that there are none', () => {
    expect(setting(undefined, here)).toBe('')
    expect(setting(undefined, { own: true, size: 'small' })).toContain('There are no machines for threads here now')
  })
})

describe('a viewer', () => {
  const controls = (over: Partial<ThreadRecord>, access: WorkspaceAccess, runs = true) => {
    const of = thread(over)
    const app = runs ? withApp(<ThreadAppLine thread={of} />) : <ThreadAppsContext.Provider value={{ available: true, apps: new Map(), reload: () => {}, workspaceId: 'w', projectSlug: 'p' }}><ThreadAppLine thread={of} /></ThreadAppsContext.Provider>
    const markup = draw(<>{app}<ThreadCardChecks workspaceId="w" projectSlug="p" thread={of} /></>, { access })
    return ['thread-app-run', 'thread-app-stop', 'done-when-edit'].filter(id => markup.includes(`"${id}"`))
  }

  test('finds nothing to press at a thread, on a machine of its own or in the workspace', () => {
    expect(controls({}, 'viewer')).toEqual([])
    expect(controls({}, 'viewer', false)).toEqual([])
    expect(controls({}, 'editor')).toEqual(['thread-app-stop', 'done-when-edit'])
    expect(controls({}, 'editor', false)).toEqual(['thread-app-run', 'done-when-edit'])
    expect(controls({ machine: undefined }, 'viewer')).toEqual([])
    expect(controls({ machine: undefined }, 'editor')).toEqual(['thread-app-stop', 'done-when-edit'])
  })

  test('reads why there is no message box', () => {
    expect(words(draw(<LooksOnly />, { access: 'viewer' }))).toContain("You can read this workspace's chats, threads and files.")
  })

  test('keeps what they had written and not sent in sight, to read and to copy', () => {
    for (const box of [<LooksOnly unsent={'Ask Olivia\nabout the budget'} />, <NoStartRight unsent={'Ask Olivia\nabout the budget'} />]) {
      const markup = draw(box, { access: 'viewer' })
      expect(markup).toContain('You had written this, and it was not sent')
      expect(markup).toContain('Ask Olivia\nabout the budget')
      expect(markup).toContain('title="Copy"')
    }
    for (const nothing of [undefined, '', ' \n ']) expect(draw(<LooksOnly unsent={nothing} />, { access: 'viewer' })).not.toContain('unsent-text')
  })
})
