import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { ThreadRecord } from '../types.ts'
import {
  STATUS_BOARD_COLLECTION,
  STATUS_BOARD_ENGLISH,
  statusBoardFacts,
  statusBoardNeeds,
  statusBoardPage,
  statusBoardWakeLine,
  statusBoardWrites,
  type StatusBoardRow,
} from '../status-board.ts'
import { buildCoordinatorWake } from '../wake.ts'
import { capabilitiesInContent } from '../../artifacts/capabilities.ts'
import { projectThreadSettings } from '../project-settings.ts'
import { COORDINATOR_PROMPT } from '../../modes/prompts/coordinator-prompt.ts'

// ART-47 (#280): the coordinator's status board, a row per thread kept live by the app.

const AT = '2026-11-19T10:00:00.000Z'

function thread(id: string, over: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id, title: `Thread ${id}`, task: 'Do it', createdAt: AT, folder: '/repo', isolation: 'worktree',
    waitsFor: [], doneWhen: [], labels: [], sessionId: `s-${id}`, ...over,
  } as ThreadRecord
}

function report(outcome: 'finished' | 'blocked' | 'failed' | 'stopped', over: Record<string, unknown> = {}): ThreadRecord['lastReport'] {
  return {
    at: '2026-11-19T10:30:00.000Z',
    report: { outcome, summary: `It ${outcome}.`, asked: 'a', did: 'b', assumed: [], couldNotReach: [], doneWhen: [], ...over },
  } as ThreadRecord['lastReport']
}

const rowsOf = (writes: ReturnType<typeof statusBoardWrites>) =>
  writes.map(w => ({ id: w.id, data: 'data' in w ? w.data : undefined }))

describe('status board rows (ART-47)', () => {
  it('makes one row per new thread with its title, state, tone and order', () => {
    const writes = statusBoardWrites([thread('a', { running: true }), thread('b', { sessionId: undefined })], [])
    expect(writes.map(w => [w.op, w.collection, w.id])).toEqual([['set', STATUS_BOARD_COLLECTION, 'a'], ['set', STATUS_BOARD_COLLECTION, 'b']])
    expect(writes[0]).toMatchObject({ data: { title: 'Thread a', state: 'Working', stateKey: 'working', tone: 'info', needs: '', summary: '', done: false, order: AT, pr: '', reportedAt: '' } })
    expect(writes[1]).toMatchObject({ data: { state: 'Queued', stateKey: 'queued', tone: 'info' } })
  })

  it('a finished thread and one waiting on the person show their states and what it needs', () => {
    const finished = thread('a', { lastReport: report('finished') })
    const waiting = thread('b', { lastReport: report('blocked', { question: { text: 'Which database, Postgres or SQLite?', suggestions: [] } }) })
    const [a, b] = statusBoardWrites([finished, waiting], []).map(w => (w as { data: StatusBoardRow }).data)
    expect(a).toMatchObject({ state: 'Finished', tone: 'good', needs: '', reportedAt: '2026-11-19T10:30:00.000Z' })
    expect(b).toMatchObject({ state: 'Needs you', stateKey: 'needs_you', tone: 'warn', needs: 'Answer its question: Which database, Postgres or SQLite?' })
    expect(b!.asked).toBe(b!.needs)
  })

  it('a stop the person did not make asks them to resume; a stop by the coordinator needs nothing', () => {
    const stopped = thread('a', { stopped: { reason: 'person', at: AT } })
    expect(statusBoardFacts(stopped)).toMatchObject({ state: 'Stopped', tone: 'warn' })
    expect(statusBoardNeeds(stopped)).toBe('It stopped: resume it or tell it how to go on')
    const closed = thread('b', { stopped: { reason: 'app_closed', at: AT } })
    expect(statusBoardFacts(closed).state).toBe('Stopped when Nexgile Code stopped')
    expect(statusBoardNeeds(thread('c', { stopped: { reason: 'coordinator', at: AT } }))).toBe('')
  })

  it('names an approval, a failed report and its pull request', () => {
    const asking = thread('a', { running: true, asks: [{ id: 'k', kind: 'bash', tool: 'Bash', command: 'npm test', at: AT }] } as Partial<ThreadRecord>)
    expect(statusBoardNeeds(asking)).toBe('Approve: run npm test')
    expect(statusBoardNeeds(thread('b', { lastReport: report('failed') }))).toBe('It failed: It failed.')
    const withPr = thread('c', { pr: { number: 12, url: 'https://github.com/o/r/pull/12', repo: 'o/r', state: 'open', checks: 'passing', review: 'none', at: AT } } as Partial<ThreadRecord>)
    expect(statusBoardFacts(withPr)).toMatchObject({ pr: '#12 open', prUrl: 'https://github.com/o/r/pull/12' })
  })

  it('writes only what changed, and nothing when the rows already say it', () => {
    const working = thread('a', { running: true })
    const rows = rowsOf(statusBoardWrites([working], []))
    expect(statusBoardWrites([working], rows)).toEqual([])
    const stopped = thread('a', { stopped: { reason: 'person', at: AT } })
    expect(statusBoardWrites([stopped], rows)).toEqual([{
      op: 'update', collection: STATUS_BOARD_COLLECTION, id: 'a',
      data: { state: 'Stopped', stateKey: 'stopped', tone: 'warn', needs: 'It stopped: resume it or tell it how to go on', asked: 'It stopped: resume it or tell it how to go on' },
    }])
  })

  it('takes away its own needs once the thread waits on nothing, and leaves the coordinator\'s words', () => {
    const waiting = thread('a', { stopped: { reason: 'person', at: AT } })
    const rows = rowsOf(statusBoardWrites([waiting], []))
    const working = thread('a', { running: true })
    const [write] = statusBoardWrites([working], rows)
    expect(write).toMatchObject({ op: 'update', data: { state: 'Working', needs: '', asked: '' } })
    // The coordinator wrote its own words over the app's: they stay
    const rewritten = [{ id: 'a', data: { ...(rows[0]!.data as object), needs: 'Decide on the API key' } }]
    const [kept] = statusBoardWrites([working], rewritten)
    expect((kept as { data: Partial<StatusBoardRow> }).data.needs).toBeUndefined()
    expect((kept as { data: Partial<StatusBoardRow> }).data.asked).toBe('')
    // The summary is the coordinator's: never written over
    const summarized = [{ id: 'a', data: { ...(rows[0]!.data as object), summary: 'Waiting on the API key' } }]
    expect(JSON.stringify(statusBoardWrites([working], summarized))).not.toContain('summary')
  })

  it('a resolved thread is done; a thread no longer in the project loses its row', () => {
    const rows = rowsOf(statusBoardWrites([thread('a'), thread('b')], []))
    const resolved = thread('a', { resolvedAt: AT, resolvedBy: 'person' } as Partial<ThreadRecord>)
    const writes = statusBoardWrites([resolved], rows)
    expect(writes).toContainEqual(expect.objectContaining({ op: 'update', id: 'a', data: expect.objectContaining({ state: 'Resolved', done: true, tone: 'good' }) }))
    expect(writes).toContainEqual({ op: 'delete', collection: STATUS_BOARD_COLLECTION, id: 'b' })
  })
})

describe('status board page and coordinator (ART-47)', () => {
  it('the page declares db, draws rows from it as text, and keeps no thread in its HTML', () => {
    const html = statusBoardPage()
    expect(capabilitiesInContent(html)).toEqual(['db'])
    expect(html).toContain('<title>Workstream status</title>')
    expect(html).toContain('db.watch')
    expect(html).toContain('textContent')
    expect(html).not.toContain('innerHTML')
    expect(html).toContain('prefers-color-scheme: dark')
    expect(html).toContain(':root[data-theme="dark"]')
    // Only the kit's own fonts are loaded: nothing from the network
    expect([...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1])).toEqual(['kit:fonts/public-sans.css', 'kit:fonts/jetbrains-mono.css'])
  })

  it('its English is the app\'s en.json, word for word', () => {
    const en = JSON.parse(readFileSync(join(import.meta.dir, '../../i18n/locales/en.json'), 'utf-8')) as Record<string, string>
    for (const [key, english] of Object.entries(STATUS_BOARD_ENGLISH)) expect([key, en[key]]).toEqual([key, english])
  })

  it('the wake names the board in the project part; on by default in project settings', () => {
    const line = statusBoardWakeLine({ id: 'board-1', name: 'Project status' })
    expect(line).toBe('Status board: "Project status" (artifact id board-1); its rows are in collection "threads", each row\'s id a thread\'s id.')
    const wake = buildCoordinatorWake({
      project: { name: 'Market', folder: null, folderTrusted: null, openPullRequests: true, maxAtOnce: 3, statusBoard: { id: 'board-1', name: 'Project status' } },
      instructions: '', memory: '', threads: [], chat: [], events: [],
    })
    expect(wake).toContain(line)
    expect(buildCoordinatorWake({
      project: { name: 'Market', folder: null, folderTrusted: null, openPullRequests: true, maxAtOnce: 3 },
      instructions: '', memory: '', threads: [], chat: [], events: [],
    })).not.toContain('Status board')
    // Its prompt tells it to write a reporting thread's summary with write_rows, without being asked
    expect(COORDINATOR_PROMPT).toContain('STATUS BOARD\n\nWhen <project> names a "Status board"')
    expect(COORDINATOR_PROMPT).toContain('update its row as part of handling the report, without being asked and before your reply: one write_rows call')
    expect(COORDINATOR_PROMPT).toContain('Never update the board\'s page (it is refused), never make a second board')
    // Off unless the person turns it on: no workstream gets the page unasked
    expect(projectThreadSettings({}).statusBoard).toBe(false)
    expect(projectThreadSettings({ threadSettings: { statusBoard: true } }).statusBoard).toBe(true)
    expect(projectThreadSettings({ threadSettings: { statusBoard: false } }).statusBoard).toBe(false)
  })
})
