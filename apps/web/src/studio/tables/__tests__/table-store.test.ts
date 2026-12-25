/** A decision table that somebody changes (STU-9), and how it becomes a version while other people save too. */
import { describe, expect, test } from 'bun:test'
import type { StudioSave } from '@nexgile/platform-client'
import type { TableDraft } from '@nexgile/agent-spec/tables'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { reasonOf } from '../../../shell/errors'
import { createWebPlatformClient } from '../../../shell/platform'
import type { DraftKeeper, KeptDraft } from '../../code/kept-drafts'
import { removeRows, write } from '../edits'
import { TableStore } from '../table-store'
import { FILE, madeUp, PATH } from './made-up'

/** What this browser keeps, in memory. */
class Keeper implements DraftKeeper {
  readonly drafts = new Map<string, KeptDraft>()
  readonly held = new Set<string>()
  refuses = false
  private check() { if (this.refuses) throw new Error('quota') }
  async list() { this.check(); return [...this.drafts.values()].filter(({ id }) => !this.held.has(id)) }
  async keep(draft: Omit<KeptDraft, 'userId' | 'orgId' | 'projectId'>) { this.check(); this.drafts.set(draft.id, structuredClone({ userId: 'olivia', orgId: IDS.acme, projectId: IDS.created, ...draft })) }
  async forget(id: string) { this.drafts.delete(id) }
  hold(id: string) { this.held.add(id); return () => { this.held.delete(id) } }
  close() {}
}

const version = (number: number) => ({ version: number, madeBy: 'person', author: null, at: '2026-12-25T09:00:00.000Z', message: '', basedOn: number - 1 || null, joined: false, restoredFrom: null, files: 1, sizeBytes: 1, changedFiles: 1 })
const JOINED = { from: 2, to: 2, files: [PATH] }
const saved = (number: number, joined: object | null = null): Answer => ({ status: 201, body: { saved: true, version: version(number), joined } })
const conflict = (currentVersion: number) => errorAnswer(409, 'conflict', { reason: 'same_place_changed', currentVersion, conflicts: [] })

type Save = (body: StudioSave, count: number) => Answer | Promise<Answer>
function setUp({ save = () => saved(2), packages = {}, keeper = new Keeper(), text = FILE }: { save?: Save; packages?: Record<number, string | null>; keeper?: Keeper; text?: string } = {}) {
  const saves: { body: Required<StudioSave>; key: string | undefined }[] = []
  const { fetch } = fakeFetch(async ({ method, path, body, headers }) => {
    if (method === 'POST') {
      saves.push({ body: body as Required<StudioSave>, key: (headers as Record<string, string>)['idempotency-key'] })
      return save(body as StudioSave, saves.length)
    }
    const number = Number(/versions\/(\d+)\/package$/.exec(path)![1])
    const content = packages[number]
    const files = content === null ? [] : [{ path: PATH, content, sizeBytes: 1, sha256: '0'.repeat(64), since: 1 }]
    return { status: 200, body: { version: number, files } }
  })
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const store = new TableStore({ client, orgId: IDS.acme, projectId: IDS.created, keeper, now: () => 7 }, madeUp(1, text))
  const now = () => store.getSnapshot()
  const type = (row: number, column: number, words: string) => store.change(write(now(), [{ row, column, text: words }], store.known))
  const cells = () => now().draft.rows.map(({ id, cells: texts }) => `${id}: ${texts.join(' | ')}`)
  return { store, saves, keeper, now, type, cells }
}
const NOTE = 4

describe('changing a table', () => {
  test('it opens as texts, and each change can be taken back and made again', () => {
    const { store, now, type, cells } = setUp()
    expect(cells()).toEqual(['small: any | < 1000.00 | team | ', 'large: DE, AT | >= 1000.00 | finance | 3', 'swiss: CH | >= 1000.00 | board | '])
    type(0, 2, 'finance')
    type(3, 0, 'CH')
    expect(cells().slice(3)).toEqual(['row-1: CH |  |  | '])
    expect([now().isChanged, now().canUndo, now().canRedo]).toEqual([true, true, false])
    store.undo()
    store.undo()
    expect([now().isChanged, now().canUndo, now().canRedo]).toEqual([false, false, true])
    store.undo()
    store.redo()
    expect(cells()[0]).toBe('small: any | < 1000.00 | finance | ')
    // a new change ends the way forward
    type(0, 2, 'board')
    expect(now().canRedo).toBe(false)
  })

  test('the same text again is no change, and a name is not given to a second row, also after the first one went', () => {
    const { store, now, type, cells } = setUp()
    type(0, 2, 'team')
    expect([now().isChanged, now().canUndo]).toEqual([false, false])
    type(3, 0, 'CH')
    store.change(removeRows(now().draft, { from: 3, to: 3 }))
    type(3, 0, 'DE')
    expect(cells()[3]).toBe('row-2: DE |  |  | ')
  })
})

describe('saving', () => {
  test('only the changed lines of the file are different, and nobody approved it like this', async () => {
    const { store, saves, now, type } = setUp()
    type(1, 3, '5')
    type(0, NOTE, 'Since May')
    expect(await store.save('Finance asked for it')).toBe(true)
    const { body } = saves[0]!
    expect([body.base, body.message, body.deleted, body.files.map(({ path }) => path)]).toEqual([1, 'Finance asked for it', [], [PATH]])
    const [before, after] = [FILE.split('\n'), body.files[0]!.content.split('\n')]
    expect(before.filter((line) => !after.includes(line))).toEqual([
      '      then: { by: finance, days: 3 }', 'state: approved', `approved: { by: "person:maja@acme.test", at: "2026-12-20T10:00:00Z", digest: "sha256:${'0'.repeat(64)}", tested: true }`,
    ])
    expect(after.filter((line) => !before.includes(line))).toEqual(['      note: Since May', '      then: { by: finance, days: 5 }', 'state: draft'])
    expect([now().isChanged, now().saving, now().saved, now().base.version, now().base.rule.state]).toEqual([false, false, { version: 2, joined: false }, 2, 'draft'])
  })

  test('a table with a mistake is not sent', async () => {
    const { store, saves, type, now } = setUp()
    type(3, 0, 'CH')
    expect(await store.save('')).toBe(false)
    expect([saves.length, now().saving, now().isChanged]).toEqual([0, false, true])
    // and nothing is sent when nothing changed
    store.undo()
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(0)
  })

  test('what is written while the save is on its way is a change of the new version, and undo leads back over the save', async () => {
    let answer = (_: Answer) => {}
    const { store, saves, now, type, cells } = setUp({ save: () => new Promise((resolve) => { answer = resolve }) })
    type(1, 3, '5')
    const saving = store.save('')
    await Promise.resolve()
    expect(now().saving).toBe(true)
    // a second press sends nothing
    expect(await store.save('')).toBe(false)
    type(2, 3, '9')
    while (saves.length === 0) await new Promise((resolve) => setTimeout(resolve))
    answer(saved(2))
    expect(await saving).toBe(true)
    expect([now().base.version, now().isChanged, now().saved]).toEqual([2, true, null])
    expect(cells().slice(1)).toEqual(['large: DE, AT | >= 1000.00 | finance | 5', 'swiss: CH | >= 1000.00 | board | 9'])

    const other = setUp()
    other.type(1, 3, '5')
    await other.store.save('')
    other.store.undo()
    expect([other.now().isChanged, other.cells()[1]]).toEqual([true, 'large: DE, AT | >= 1000.00 | finance | 3'])
  })

  test('a lost answer: the second press sends the same save, and another one after a change', async () => {
    const { store, saves, now, type } = setUp({ save: (_, count) => (count < 3 ? errorAnswer(500, 'internal') : saved(2)) })
    type(1, 3, '5')
    expect(await store.save('')).toBe(false)
    expect(now().refused).toHaveProperty('error')
    await store.save('')
    type(1, 3, '6')
    expect(await store.save('')).toBe(true)
    expect(now().refused).toBeNull()
    expect(saves[0]!.key).toBe(saves[1]!.key!)
    expect(saves[2]!.key).not.toBe(saves[1]!.key!)
  })
})

describe('other people', () => {
  const THEIRS = FILE.replace('days: 3', 'days: 8')

  test('who changed nothing sees the newest version, and who did stays on theirs', () => {
    const { store, now, type, cells } = setUp()
    store.follow(madeUp(2, THEIRS))
    expect([now().base.version, cells()[1]]).toEqual([2, 'large: DE, AT | >= 1000.00 | finance | 8'])
    type(0, 2, 'finance')
    store.follow(madeUp(3))
    expect([now().base.version, cells()[1]]).toEqual([2, 'large: DE, AT | >= 1000.00 | finance | 8'])
    // an older one, or the same again, is nothing new
    store.follow(madeUp(1))
    expect(now().base.version).toBe(2)
    // another file of the project changed, and not this one: there is nothing to put together
    const alone = setUp()
    alone.type(0, 2, 'finance')
    alone.store.follow(madeUp(2))
    expect([alone.now().base.version, alone.now().isChanged]).toEqual([2, true])
  })

  test('another row of the same table: both are in the next version', async () => {
    const { store, saves, now, type, cells } = setUp({ save: (_, count) => (count === 1 ? conflict(2) : saved(3)), packages: { 2: THEIRS } })
    type(1, 2, 'board')
    expect(await store.save('x')).toBe(true)
    expect(saves.map(({ body }) => body.base)).toEqual([1, 2])
    expect(saves[1]!.body.files[0]!.content).toContain('then: { by: board, days: 8 }')
    expect([now().base.version, now().isChanged, now().both.length, cells()[1]]).toEqual([3, false, 0, 'large: DE, AT | >= 1000.00 | board | 8'])
  })

  test('the same cell: nothing is saved until the person decided about it', async () => {
    const { store, saves, now, type, cells } = setUp({ save: (_, count) => (count === 1 ? conflict(2) : saved(3)), packages: { 2: THEIRS } })
    type(1, 3, '5')
    expect(await store.save('')).toBe(false)
    expect([now().both, now().brought, now().refused, now().base.version]).toEqual([[{ row: 'large', column: 3, theirs: '8' }], 2, null, 2])
    expect(cells()[1]).toBe('large: DE, AT | >= 1000.00 | finance | 5')
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(1)
    store.settle(now().both[0]!)
    expect(await store.save('')).toBe(true)
    expect([saves[1]!.body.base, saves[1]!.body.files[0]!.content.includes('days: 5')]).toEqual([2, true])
  })

  test('taking the words of the other person leaves nothing to save', async () => {
    const { store, now, type } = setUp({ save: () => conflict(2), packages: { 2: THEIRS } })
    type(1, 3, '5')
    await store.save('')
    type(1, 3, '8')
    expect([now().isChanged, now().both, now().brought]).toEqual([false, [], null])
  })

  test('somebody saved the very same before: it is saved', async () => {
    const { store, saves, now, type } = setUp({ save: () => conflict(2), packages: { 2: THEIRS } })
    type(1, 3, '8')
    expect(await store.save('')).toBe(true)
    expect([saves.length, now().saved, now().isChanged]).toEqual([1, { version: 2, joined: true }, false])
  })

  test('the server put both together: the table shows what the version says', async () => {
    const both = THEIRS.replace('then: { by: team }', 'then: { by: finance }')
    const { store, now, type, cells } = setUp({ save: () => saved(3, JOINED), packages: { 3: both } })
    type(0, 2, 'finance')
    expect(await store.save('')).toBe(true)
    expect([now().saved, now().base.version, now().isChanged]).toEqual([{ version: 3, joined: true }, 3, false])
    expect(cells().slice(0, 2)).toEqual(['small: any | < 1000.00 | finance | ', 'large: DE, AT | >= 1000.00 | finance | 8'])
  })

  test('the rule is gone: nothing of the person is lost', async () => {
    const { store, now, type, cells } = setUp({ save: () => conflict(2), packages: { 2: null } })
    type(1, 3, '5')
    expect(await store.save('')).toBe(false)
    expect([now().refused, now().isChanged, cells()[1]]).toEqual(['gone', true, 'large: DE, AT | >= 1000.00 | finance | 5'])
  })

  test('people who save again and again do not keep the page busy for ever', async () => {
    const { store, saves, now, type } = setUp({ save: (_, count) => conflict(count + 1), packages: { 2: THEIRS, 3: FILE, 4: THEIRS } })
    type(0, 2, 'finance')
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(3)
    expect(reasonOf((now().refused as { error: unknown }).error)).toBe('same_place_changed')
  })
})

describe('what this browser keeps', () => {
  const later = () => new Promise((resolve) => setTimeout(resolve))

  test('a tab that closes loses nothing, also when a cell is not right yet', async () => {
    const keeper = new Keeper()
    const first = setUp({ keeper })
    await first.store.open()
    first.type(3, 0, 'not finished (')
    first.store.close()
    await later()
    expect(keeper.held.size).toBe(0)

    const second = setUp({ keeper })
    await second.store.open()
    expect(second.now().kept).toHaveLength(1)
    second.store.goOnWith(second.now().kept[0]!)
    expect([second.now().kept, second.now().isChanged, second.cells()[3]]).toEqual([[], true, 'row-1: not finished ( |  |  | '])
    // another tab is not offered what is being written here
    const third = setUp({ keeper })
    await third.store.open()
    expect(third.now().kept).toEqual([])
    // and what was taken back is not offered again
    second.store.change(removeRows(second.now().draft, { from: 3, to: 3 }))
    await later()
    expect(keeper.drafts.size).toBe(0)
  })

  test('others saved since then: both are put together at once', async () => {
    const keeper = new Keeper()
    const first = setUp({ keeper })
    first.type(0, 2, 'finance')
    first.type(1, 3, '5')
    first.store.close()
    await later()
    const second = setUp({ keeper, text: FILE })
    second.store.follow(madeUp(2, FILE.replace('days: 3', 'days: 8').replace('by: board', 'by: team')))
    await second.store.open()
    second.store.goOnWith(second.now().kept[0]!)
    expect([second.now().base.version, second.now().both]).toEqual([2, [{ row: 'large', column: 3, theirs: '8' }]])
    expect(second.cells()).toEqual(['small: any | < 1000.00 | finance | ', 'large: DE, AT | >= 1000.00 | finance | 5', 'swiss: CH | >= 1000.00 | team | '])
  })

  test('drafts of other tables and of the code editor are not offered here, and thrown away is thrown away', async () => {
    const keeper = new Keeper()
    const draft: TableDraft = { fits: 'one', rows: [], otherwise: null }
    await keeper.keep({ id: 'code', base: 1, changes: [[PATH, 'x']], at: 1 })
    await keeper.keep({ id: 'other', base: 1, changes: [], table: { rule: 'another', text: FILE, draft }, at: 1 })
    await keeper.keep({ id: 'this', base: 1, changes: [], table: { rule: 'who-approves', text: FILE, draft }, at: 1 })
    const { store, now } = setUp({ keeper })
    await store.open()
    expect(now().kept.map(({ id }) => id)).toEqual(['this'])
    await store.throwAway(now().kept[0]!)
    expect([now().kept, [...keeper.drafts.keys()]]).toEqual([[], ['code', 'other']])
  })

  test('a browser that keeps nothing says so, and everything else goes on', async () => {
    const keeper = new Keeper()
    keeper.refuses = true
    const { store, now, type } = setUp({ keeper })
    await store.open()
    expect(now().keeps).toBe(false)
    type(1, 3, '5')
    expect(await store.save('')).toBe(true)
  })
})
