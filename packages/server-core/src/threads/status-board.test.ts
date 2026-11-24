import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { readThreadsIndex, writeThreadsIndex } from '@nexgile/shared/threads'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { STATUS_BOARD_COLLECTION, statusBoardPage } from '@nexgile/shared/threads/status-board'
import { ArtifactService } from '../artifacts/service'
import { buildArtifactToolCallbacks } from '../artifacts/tool-callbacks'
import { lintPageContract } from '../artifacts/contract-lint'
import { StatusBoardKeeper } from './status-board'
import { hiddenStatusBoardId, isProjectStatusBoard, shownStatusBoard } from './status-board-id'

// ART-47 (#280): the keeper makes the coordinator's board once and keeps a row per thread.

const WS = 'ws-art47'
const AT = '2026-11-19T10:00:00.000Z'
let root: string
let service: ArtifactService

function thread(id: string, over: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id, title: `Thread ${id}`, task: 'Do it', createdAt: AT, folder: '/repo', isolation: 'worktree',
    waitsFor: [], doneWhen: [], labels: [], ...over,
  } as ThreadRecord
}

/** A project with these threads; its Status board turned on unless `statusBoard` says otherwise (null: never set). */
function setUp(threads: ThreadRecord[], statusBoard: boolean | null = true) {
  const made = createProject(root, { name: 'Market' })
  const config = statusBoard === null ? made : updateProject(root, made.slug, { threadSettings: { statusBoard } })
  writeThreadsIndex(root, config.slug, { version: 1, threads, coordinatorSessionId: 'coord-1' } as Parameters<typeof writeThreadsIndex>[2])
  const keeper = new StatusBoardKeeper({
    resolve: (_ws, id) => loadProjectById(root, id)!,
    artifacts: service,
    artifactsAllowed: () => true,
  })
  return { config, keeper }
}

const rows = async (id: string) => (await service.readRows({ id: WS, rootPath: root }, id, STATUS_BOARD_COLLECTION)).collections[0]!.rows

describe('status board keeper (ART-47)', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'art47-'))
    service = new ArtifactService()
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('makes nothing for a project that never turned its Status board on: it is off unless turned on', async () => {
    const { config, keeper } = setUp([thread('a', { sessionId: 's-a', running: true }), thread('b')], null)
    expect(config.threadSettings?.statusBoard).toBeUndefined()
    expect(await keeper.keep(WS, config.id)).toBeNull()
    expect(readThreadsIndex(root, config.slug).statusBoardId).toBeUndefined()
    expect(await service.list({ id: WS, rootPath: root })).toHaveLength(0)
    expect(shownStatusBoard(root, config)).toBeNull()
  })

  it('makes nothing before the first thread', async () => {
    const { config, keeper } = setUp([])
    expect(await keeper.keep(WS, config.id)).toBeNull()
    expect(readThreadsIndex(root, config.slug).statusBoardId).toBeUndefined()
  })

  it('makes the board once for the coordinator, pinned, and a row per thread', async () => {
    const { config, keeper } = setUp([thread('a', { sessionId: 's-a', running: true }), thread('b')])
    const id = (await keeper.keep(WS, config.id))!
    expect(id).toBeTruthy()
    expect(readThreadsIndex(root, config.slug).statusBoardId).toBe(id)
    const board = (await service.get({ id: WS, rootPath: root }, id))!
    expect(board).toMatchObject({ type: 'html', name: 'Workstream status', pinned: true, owner: { kind: 'coordinator', projectId: config.id, sessionId: 'coord-1' } })
    expect(board.provenance).toMatchObject({ place: 'project-chat', projectId: config.id })
    expect((await rows(id)).map(r => [r.id, (r.data as { state: string }).state])).toEqual([['a', 'Working'], ['b', 'Queued']])
    // Kept again: the same board, no second one
    expect(await keeper.keep(WS, config.id)).toBe(id)
    expect(await service.list({ id: WS, rootPath: root })).toHaveLength(1)
    expect(isProjectStatusBoard(root, board)).toBe(true)
    expect(shownStatusBoard(root, config)).toEqual({ id, name: 'Workstream status' })
  })

  it('follows a stopped thread without a coordinator turn, and drops a thread that is gone', async () => {
    const { config, keeper } = setUp([thread('a', { sessionId: 's-a', running: true }), thread('b')])
    const id = (await keeper.keep(WS, config.id))!
    writeThreadsIndex(root, config.slug, { ...readThreadsIndex(root, config.slug), threads: [thread('a', { sessionId: 's-a', stopped: { reason: 'person', at: AT } })] })
    await keeper.keep(WS, config.id)
    const after = await rows(id)
    expect(after.map(r => r.id)).toEqual(['a'])
    expect(after[0]!.data).toMatchObject({ state: 'Stopped', tone: 'warn', needs: 'It stopped: resume it or tell it how to go on' })
  })

  it('a board the person deleted is not made again; the setting off keeps and shows nothing', async () => {
    const { config, keeper } = setUp([thread('a')])
    const id = (await keeper.keep(WS, config.id))!
    await service.delete({ id: WS, rootPath: root }, id)
    expect(await keeper.keep(WS, config.id)).toBeNull()
    expect(await service.list({ id: WS, rootPath: root })).toHaveLength(0)

    const second = setUp([thread('x')])
    const other = (await second.keeper.keep(WS, second.config.id))!
    const off = updateProject(root, second.config.slug, { threadSettings: { statusBoard: false } })
    writeThreadsIndex(root, off.slug, { ...readThreadsIndex(root, off.slug), threads: [thread('x', { resolvedAt: AT })] })
    expect(await second.keeper.keep(WS, off.id)).toBeNull()
    expect(((await rows(other))[0]!.data as { state: string }).state).toBe('Queued')
    expect(hiddenStatusBoardId(root, off)).toBe(other)
    expect(shownStatusBoard(root, off)).toBeNull()
    expect((await service.listForProject({ id: WS, rootPath: root }, off.id)).map(e => e.artifact.id)).not.toContain(other)
  })

  it('its page passes the page contract with no finding', () => {
    expect(lintPageContract(statusBoardPage())).toEqual([])
  })

  it('refuses an update of the board page and a thread writing its rows; the coordinator writes them', async () => {
    const { config, keeper } = setUp([thread('a', { sessionId: 's-a' })])
    const id = (await keeper.keep(WS, config.id))!
    const tools = (facts: Parameters<typeof buildArtifactToolCallbacks>[0]['facts']) => buildArtifactToolCallbacks({
      workspace: { id: WS, rootPath: root },
      facts,
      workingDirectory: () => undefined,
      isAttended: () => true,
      confirm: async () => false,
      service,
    })
    const coordinator = tools(() => ({ sessionId: 'coord-1', coordinatorOf: config.id }))
    await expect(coordinator.update({ id, base: 1, content: '<!doctype html><title>Other page</title>', changeNote: 'Changed the page' })).rejects.toThrow(/is the project's status board/)
    const fromThread = tools(() => ({ sessionId: 's-a', thread: { projectId: config.id, threadId: 'a' } }))
    await expect(fromThread.writeRows(id, [{ update: { collection: STATUS_BOARD_COLLECTION, id: 'a', data: { summary: 'Done' } } }])).rejects.toThrow(/Only the project's coordinator writes the rows/)
    await coordinator.writeRows(id, [{ update: { collection: STATUS_BOARD_COLLECTION, id: 'a', data: { summary: 'Made the table.' } } }])
    expect((await rows(id))[0]!.data).toMatchObject({ summary: 'Made the table.', title: 'Thread a' })
  })
})
