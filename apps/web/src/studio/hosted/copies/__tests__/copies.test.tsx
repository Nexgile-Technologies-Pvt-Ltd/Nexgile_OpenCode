/** The cards, the history and the way to an own Runtime (RDY-7) without a browser: what they say in each state, and to whom. In the browser: apps/web/e2e/studio/hosted-copies.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  STUDIO_HOSTED_RESTORE_PROBLEMS, STUDIO_HOSTED_RESTORE_STATES, STUDIO_HOSTED_UPDATE_STATES, StudioHostedCopies, type StudioHostedLook, type StudioHostedRestore, type StudioHostedUpdate,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../../shell/__tests__/fake-fetch'
import { matchStudioRoute, studioHostedCopiesPath, studioHostedMovePath } from '../../../paths'
import { BackupsCard } from '../BackupsCard'
import { checkAsk } from '../dialogs'
import { askedList } from '../HistoryPage'
import { MoveView } from '../MovePage'
import { UpdatesCard } from '../UpdatesCard'
import { copiesProblem, dayNames, farOf, foundWords, hourName, lookAgainAfter, reachOf, RESTORE_PROBLEMS, RESTORE_STATES, UPDATE_STATES, windowWords } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const nothing = () => {}
const HOUR = 3_600_000
const NOW = Date.now()
const at = (ms: number) => new Date(ms).toISOString()
const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
const ADAM = { id: IDS.otherSession, name: 'Adam <b>Admin</b>' }

const TRIED: StudioHostedRestore = {
  id: IDS.beta, kind: 'tried', state: 'done', moment: at(NOW - 26 * HOUR), askedBy: null, askedAt: at(NOW - 25 * HOUR), reason: '', answeredBy: null, answeredAt: null, readyAt: null, endedBy: null, endedAt: at(NOW - 24 * HOUR), until: null,
  address: null, progress: null, problem: null, found: { rows: 12_345, runs: 1_200, openRuns: 2, files: 14, minutes: 6, doneSince: null }, mayAnswer: false,
}
const ASKED: StudioHostedRestore = { ...TRIED, id: IDS.created, kind: 'asked', state: 'asked', askedBy: OLIVIA, askedAt: at(NOW), endedAt: null, reason: 'Somebody deleted <b>the wrong</b> cases', until: at(NOW + 24 * HOUR), found: null }
const UPDATE: StudioHostedUpdate = {
  id: IDS.created, state: 'announced', from: '1.8.2', to: '1.8.3', isSecurity: false, announcedAt: at(NOW), beginsAt: '2027-01-17T01:00:00.000Z', askedBy: null, endedAt: null, heldMs: null, awayMs: null, work: null, problem: null,
}
const COPIES: StudioHostedCopies = {
  hostedId: IDS.acme, edits: 3, hasPlace: true, copiedUntil: at(NOW - 4 * 60_000), problem: null, whole: null, moments: [{ from: at(NOW - 7 * 24 * HOUR), to: at(NOW - 4 * 60_000) }],
  days: Array.from({ length: 35 }, (_, i) => ({ id: `0190aaaa-0000-7000-8000-${String(i).padStart(12, '0')}`, at: at(NOW - i * 24 * HOUR - HOUR) })), tried: TRIED, restore: null, others: 1, version: '1.8.2', newest: '1.8.3',
  window: { day: 0, hour: 2, timeZone: 'Europe/Berlin', nextAt: '2027-01-17T01:00:00.000Z' }, update: UPDATE, lastUpdate: { ...UPDATE, state: 'done', from: '1.8.1', to: '1.8.2', endedAt: at(NOW - 90 * HOUR), heldMs: 9_000, work: { runs: 200, conversations: 20, lost: 0 } }, export: null,
}
const backups = (copies: Partial<StudioHostedCopies>, may: { ask?: boolean; order?: boolean } = { ask: true, order: true }) =>
  html(<BackupsCard copies={StudioHostedCopies.parse({ ...COPIES, ...copies })} orgSlug="acme-dev" mayAsk={may.ask === true} mayOrder={may.order === true} onStep={nothing} />)
const updates = (copies: Partial<StudioHostedCopies>, may: { choose?: boolean; hurry?: boolean } = { choose: true, hurry: true }) =>
  html(<UpdatesCard copies={{ ...COPIES, ...copies }} mayChoose={may.choose === true} mayHurry={may.hurry === true} onWindow={nothing} onNow={nothing} />)
const actions = (markup: string) => [...markup.matchAll(/data-hosted-action="([\w-]+)"/g)].map(([, action]) => action!)
const rows = (markup: string) => [...markup.matchAll(/data-hosted-row="(\w+)"/g)].map(([, row]) => row!)

test('their addresses, and what an address of the history asks for', () => {
  expect(['runtimes/hosted/copies', 'runtimes/hosted/copies/', 'runtimes/hosted/move', 'runtimes/hosted/move/', 'runtimes/hosted/copy'].map(matchStudioRoute)).toEqual([{ page: 'hostedCopies' }, { page: 'hostedCopies' }, { page: 'hostedMove' }, { page: 'hostedMove' }, { page: 'notFound' }])
  expect([studioHostedCopiesPath('a b'), studioHostedMovePath('a b')]).toEqual(['/o/a%20b/studio/runtimes/hosted/copies', '/o/a%20b/studio/runtimes/hosted/move'])
  expect([askedList(''), askedList('?of=updates&find=1.8'), askedList('?of=nothing')]).toEqual([{ of: 'copies', find: '' }, { of: 'updates', find: '1.8' }, { of: 'copies', find: '' }])
})

test('each state and each problem has its words', () => {
  const keys = [...STUDIO_HOSTED_RESTORE_STATES.map((one) => RESTORE_STATES[one].word), ...STUDIO_HOSTED_RESTORE_PROBLEMS.map((one) => RESTORE_PROBLEMS[one]), ...STUDIO_HOSTED_UPDATE_STATES.map((one) => UPDATE_STATES[one].word)]
  for (const key of keys) expect(t(key), key).not.toBe(key)
  expect(new Set(keys).size).toBe(keys.length)
})

describe('backups and restore', () => {
  test('the rows as the picture has them, and what an Owner can do', () => {
    const page = backups({})
    expect(rows(page)).toEqual(['last', 'moments', 'tried'])
    const text = textOf(page)
    for (const part of ['Last backup 4 minutes ago', 'Back to each moment of the last 7 days', 'And to one moment of each day since', 'the same counts', foundWords(t, TRIED), 'Restore …', 'Needs a second person']) expect(text).toContain(part)
    expect(actions(page)).toEqual(['restore'])
    expect(page).toContain('href="/o/acme-dev/studio/runtimes/hosted/copies"')
    // everybody else reads it
    expect(actions(backups({}, {}))).toEqual([])
  })

  test('nothing there yet, no place, a full one, and one that did not come back whole', () => {
    const first = backups({ copiedUntil: null, moments: [], days: [], tried: null })
    expect(textOf(first)).toContain('Not yet. The first one is made now.')
    expect(first).toMatch(/<button[^>]*disabled=""[^>]*data-hosted-action="restore"/)
    expect(textOf(backups({ hasPlace: false }))).toContain('This installation keeps no backups')
    expect(rows(backups({ hasPlace: false }))).toEqual([])
    for (const problem of ['full', 'away'] as const) expect(backups({ problem })).toContain(`data-hosted-copies-problem="${problem}"`)
    const failed = backups({ tried: { ...TRIED, state: 'failed', problem: 'counts' } })
    expect(textOf(failed)).toContain('did not work')
    expect(textOf(failed)).toContain('had another count than the Runtime. We know it, and try it again tomorrow.')
  })

  test('a restore: each step says what happens, and shows its buttons to whoever may press them', () => {
    const shown = (restore: Partial<StudioHostedRestore>, may?: { ask?: boolean; order?: boolean }) => {
      const page = backups({ restore: { ...ASKED, ...restore } }, may)
      return { text: textOf(page), does: actions(page), page }
    }
    const asked = shown({})
    // somebody typed it, so it is shown as it was typed
    expect(asked.page).toContain('Somebody deleted &lt;b&gt;the wrong&lt;/b&gt; cases')
    expect([asked.does, shown({ mayAnswer: true }, {}).does, shown({}, {}).does]).toEqual([['restore-drop'], ['restore-yes', 'restore-no'], []])
    const making = shown({ state: 'making', until: null, progress: { phase: 'copy', done: 47, all: 100 } })
    expect(making.page).toContain('aria-valuenow="47"')
    expect(making.does).toEqual(['restore-drop'])
    const look = { state: 'ready', address: 'https://abcdefghijabcdefghij.eu.hosted.example.net', answeredBy: ADAM, answeredAt: at(NOW), readyAt: at(NOW) } as const
    expect(shown(look).does).toEqual(['restore-look', 'restore-use', 'restore-drop'])
    // everybody who may look at Studio finds the way, and nobody but an Owner does more
    expect(shown(look, {}).does).toEqual(['restore-look'])
    expect(shown(look).text).toContain('It sends nothing, no agent works in it, and nothing can be changed in it. Adam <b>Admin</b> said yes.'.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
    expect(shown({ state: 'using', until: null }).does).toEqual([])
    const over = { endedAt: at(NOW), endedBy: OLIVIA, until: null }
    const ends = (['done', 'failed', 'thrown', 'refused', 'withdrawn', 'expired'] as const).map((state) => shown({ state, ...over }))
    // the next one can be asked for
    for (const { does } of ends) expect(does).toEqual(['restore'])
    expect(new Set(ends.map(({ text }) => text)).size).toBe(6)
    expect(shown({ state: 'done', ...over, found: { ...TRIED.found!, doneSince: 3 } }).text).toContain('3 actions were done outside after that moment.')
    expect(shown({ kind: 'lost', state: 'making', askedBy: null, reason: '' }).text).toContain('The disk of the Runtime was lost.')
  })

  test('how far back, how far it is, and when the page looks again', () => {
    const of = (from: number, to = NOW) => reachOf(t, { moments: [{ from: at(from), to: at(to) }] }, 7)
    expect([of(NOW - 7 * 24 * HOUR), of(NOW - 3 * HOUR).startsWith('the time since'), reachOf(t, { moments: [] }, 7)]).toEqual(['the last 7 days', true, 'none yet'])
    expect([farOf({ progress: null }), farOf({ progress: { phase: 'copy', done: 5, all: 0 } }), farOf({ progress: { phase: 'log', done: 300, all: 100 } })]).toEqual([null, null, 100])
    const calm = { restore: null, update: null, export: null }
    expect([lookAgainAfter(calm), lookAgainAfter({ ...calm, restore: ASKED }), lookAgainAfter({ ...calm, update: { ...UPDATE, state: 'checking' } })]).toEqual([15_000, 5_000, 2_000])
  })

  test('the form: a moment that was copied, or the backup of a day, and why', () => {
    const minute = (ms: number) => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }
    const typed = { how: 'moment', at: minute(NOW - HOUR), copyId: '', reason: 'A mistake' }
    expect(checkAsk(typed, COPIES)).toEqual({})
    expect(checkAsk({ ...typed, at: '' }, COPIES)).toEqual({ at: { key: 'studio.hosted.copies.at.missing' } })
    for (const wrong of [NOW + HOUR, NOW - 8 * 24 * HOUR]) expect(checkAsk({ ...typed, at: minute(wrong) }, COPIES)).toEqual({ at: { key: 'studio.hosted.copies.at.wrong' } })
    expect(checkAsk({ ...typed, how: 'day', at: '', reason: ' a ' }, COPIES)).toEqual({ copyId: { key: 'studio.hosted.copies.day.missing' }, reason: { key: 'studio.hosted.copies.reason.missing' } })
    expect(checkAsk({ ...typed, how: 'day', copyId: COPIES.days[3]!.id }, COPIES)).toEqual({})
  })
})

describe('updates', () => {
  test('the rows as the picture has them, and who chooses the hours or says "now"', () => {
    const page = updates({})
    expect(rows(page)).toEqual(['version', 'window', 'lastUpdate'])
    const text = textOf(page)
    for (const part of ['Version 1.8.2, newest is 1.8.3', 'Next window Sunday', '1.8.3 comes then', 'Last one 1.8.2 · no run was lost', 'Choose the window', 'Now']) expect(text).toContain(part)
    expect([actions(page), actions(updates({}, { choose: true })), actions(updates({}, {}))]).toEqual([['window', 'update-now'], ['window'], []])
    // nothing to hurry
    expect(actions(updates({ newest: null, update: null }))).toEqual(['window'])
    expect(textOf(updates({ newest: null, update: null }))).toContain('1.8.2, the newest')
  })

  test('one that takes long, one that closes a hole, one under way, and one that was refused', () => {
    expect(textOf(updates({ update: { ...UPDATE, awayMs: 19 * 60_000 + 1 } }))).toContain('The Runtime is away for about 20 minutes')
    expect(textOf(updates({ update: { ...UPDATE, isSecurity: true } }))).toContain('Closes a security hole')
    const checking = updates({ update: { ...UPDATE, state: 'checking' } })
    expect([actions(checking), textOf(checking).includes('1.8.3 is tried on a copy beside the Runtime. Nothing is changed yet.')]).toEqual([['window'], true])
    // "now" was pressed a second ago: it is not offered again. One that was put off is announced like any other
    const now = { ...UPDATE, askedBy: OLIVIA, beginsAt: new Date(Date.now() - 1_000).toISOString() }
    const pressed = updates({ update: now })
    expect([actions(pressed), textOf(pressed).includes('1.8.3 is tried on a copy'), textOf(pressed).includes('comes then')]).toEqual([['window'], true, false])
    expect(actions(updates({ update: { ...now, beginsAt: new Date(Date.now() + HOUR).toISOString() } }))).toEqual(['window', 'update-now'])
    expect(textOf(updates({ lastUpdate: { ...COPIES.lastUpdate!, state: 'back', work: null } }))).toContain('The version of before works on, and we look why.')
    expect(textOf(updates({ lastUpdate: { ...COPIES.lastUpdate!, work: { runs: 9, conversations: 0, lost: 2 } } }))).toContain('2 runs or conversations were lost. We know it')
  })

  test('the hours in the clocks of the customer', () => {
    expect(windowWords(t, '2027-01-17T01:00:00.000Z', 'Europe/Berlin')).toMatch(/^Sunday,? 17 Jan(,| at) 02:00( \(Europe\/Berlin\))?$|^Sunday, Jan 17(,| at) 02:00 AM( \(Europe\/Berlin\))?$/)
    // the same hour of the summer has another moment
    expect(windowWords(t, '2027-07-18T00:00:00.000Z', 'Europe/Berlin')).toContain('02:00')
    expect([dayNames()[0], dayNames()[6], dayNames().length]).toEqual(['Sunday', 'Saturday', 7])
    expect(hourName(23)).toMatch(/23:00|11:00 PM/)
  })
})

describe('to an own Runtime', () => {
  const look = (order: boolean, state = 'ready') => ({ hosted: { id: IDS.acme, state, version: '1.8.2', edits: 3 }, offer: { regions: [], keyProviders: [], ownDomains: false }, may: { order, manage: order } }) as unknown as StudioHostedLook
  const view = (copies: Partial<StudioHostedCopies>, order = true, state = 'ready') =>
    html(<MoveView client={{ call: () => { throw new Error('not asked') } } as never} orgId={IDS.acme} orgSlug="acme-dev" look={look(order, state)} copies={{ ...COPIES, ...copies }} error={null} onRetry={nothing} onLook={nothing} onCopies={nothing} />)
  const file = { id: IDS.beta, state: 'made', askedBy: OLIVIA, askedAt: at(NOW), madeAt: at(NOW), bytes: 5_000_000, files: 12, sha256: 'ab'.repeat(32), deletesAt: at(NOW + 7 * 24 * HOUR), deletedAt: null } as const

  test('the file at any time, the way with it, and the end of this one', () => {
    expect(actions(view({}))).toEqual(['make-export', 'leave'])
    expect(actions(view({ export: file }))).toEqual(['export', 'keys', 'make-export', 'leave'])
    expect(actions(view({ export: { ...file, state: 'making' } }))).toEqual(['leave'])
    expect(actions(view({ export: file }, false))).toEqual([])
    expect(textOf(view({ export: file }, false))).toContain('An Owner makes the file and downloads it.')
    expect(textOf(view({}))).toContain('Install a Runtime of version 1.8.2 or a newer one, with an empty database.')
    // one that has stopped has its last file on its own page
    expect(actions(view({ export: file }, true, 'leaving'))).toEqual(['export', 'keys'])
  })
})

test('a refusal says why', () => {
  const refusal = (code: string, reason?: string) => Object.assign(new Error('no'), { code, details: reason && { reason } })
  for (const reason of ['nobody_else', 'is_asked', 'no_copies', 'not_ready', 'same_person', 'answered', 'over', 'not_there', 'not_announced', 'is_made', 'changed']) {
    const { key } = copiesProblem(refusal('conflict', reason))
    expect(t(key!), reason).not.toBe(key!)
  }
  expect(copiesProblem(refusal('not_found')).key).toBe('studio.hosted.copies.refused.over')
})
