/** A decision table that somebody changes (STU-9), and how it becomes a version while other people save too. */
import { describe, expect, test } from 'bun:test'
import type { StudioSave } from '@nexgile/platform-client'
import { readPackage } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import { addColumn, changeColumn, removeColumn, renameRow, type ColumnSaid, type TableDraft } from '@nexgile/agent-spec/tables'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { reasonOf } from '../../../shell/errors'
import { createWebPlatformClient } from '../../../shell/platform'
import type { DraftKeeper, KeptDraft } from '../../code/kept-drafts'
import { removeRows, write } from '../edits'
import { isNew, newTable, otherId } from '../rule-file'
import { TableStore, type TableVersion } from '../table-store'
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

const version = (number: number) => ({ version: number, madeBy: 'person', author: null, at: '2026-12-25T09:00:00.000Z', message: '', basedOn: number - 1 || null, joined: false, restoredFrom: null, files: 1, sizeBytes: 1, changedFiles: 1, previous: number - 1 || null, standsFor: 1, withOthers: false })
const JOINED = { from: 2, to: 2, files: [PATH] }
const saved = (number: number, joined: object | null = null): Answer => ({ status: 201, body: { saved: true, version: version(number), joined } })
const conflict = (currentVersion: number) => errorAnswer(409, 'conflict', { reason: 'same_place_changed', currentVersion, conflicts: [] })

const PROJECT = { id: IDS.created, title: 'Invoices', description: '', files: 1, sizeBytes: 1, createdAt: '2026-12-25T09:00:00.000Z', createdBy: null, updatedAt: '2026-12-25T09:00:00.000Z', updatedBy: null, deleted: null }

const putTogether = (into: number) => errorAnswer(404, 'not_found', { reason: 'put_together', into })

type Save = (body: StudioSave, count: number) => Answer | Promise<Answer>
/** `packages`: the text of the rule in each version, or all files of it. `newest`: the version that the project has now. */
function setUp({ save = () => saved(2), packages = {}, keeper = new Keeper(), text = FILE, newest = () => 1, base = madeUp(1, text) }: { save?: Save; packages?: Record<number, string | null | Record<string, string> | Answer>; keeper?: Keeper; text?: string; newest?: () => number; base?: TableVersion } = {}) {
  const saves: { body: Required<StudioSave>; key: string | undefined }[] = []
  const { fetch } = fakeFetch(async ({ method, path, body, headers }) => {
    if (method === 'POST') {
      saves.push({ body: body as Required<StudioSave>, key: (headers as Record<string, string>)['idempotency-key'] })
      return save(body as StudioSave, saves.length)
    }
    const found = /versions\/(\d+)\/package$/.exec(path)
    if (!found) return { status: 200, body: { ...PROJECT, version: newest() } }
    const number = Number(found[1])
    const content = packages[number]
    if (content && typeof content === 'object' && typeof content.status === 'number') return content as Answer
    const files = Object.entries(content === null ? {} : typeof content === 'object' ? content : { [PATH]: content }).map(([file, words]) => ({ path: file, content: words, sizeBytes: 1, sha256: '0'.repeat(64), since: 1 }))
    return { status: 200, body: { version: number, files } }
  })
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const store = new TableStore({ client, orgId: IDS.acme, projectId: IDS.created, keeper, now: () => 7 }, base)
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
    expect([body.base, body.message, body.named, body.deleted, body.files.map(({ path }) => path)]).toEqual([1, 'Finance asked for it', true, [], [PATH]])
    const [before, after] = [FILE.split('\n'), body.files[0]!.content.split('\n')]
    expect(before.filter((line) => !after.includes(line))).toEqual([
      '      then: { by: finance, days: 3 }', 'state: approved', `approved: { by: "person:maja@acme.test", at: "2026-12-20T10:00:00Z", digest: "sha256:${'0'.repeat(64)}", tested: true }`,
    ])
    expect(after.filter((line) => !before.includes(line))).toEqual(['      note: Since May', '      then: { by: finance, days: 5 }', 'state: draft'])
    expect([now().isChanged, now().saving, now().saved, now().base.version, now().base.rule.state]).toEqual([false, false, { version: 2, joined: false }, 2, 'draft'])
  })

  test('what a save would send can be saved somewhere else, and there is nothing to save of a table with a mistake', async () => {
    const { store, saves, now, type } = setUp()
    type(1, 3, '5')
    const body = await store.toSave('Finance asked for it')
    expect([saves.length, now().isChanged, now().saving]).toEqual([0, true, false])
    await store.save('Finance asked for it')
    expect(body).toEqual(saves[0]!.body)
    type(3, 0, 'CH')
    expect(await store.toSave('')).toBeNull()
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
    expect('named' in other.saves[0]!.body).toBe(false)
    other.store.undo()
    expect([other.now().isChanged, other.cells()[1]]).toEqual([true, 'large: DE, AT | >= 1000.00 | finance | 3'])
  })

  test('a lost answer: the second press sends the same save, and after a change first that one and then another', async () => {
    const { store, saves, now, type, cells } = setUp({ save: (_, count) => (count < 3 ? errorAnswer(500, 'internal') : saved(count - 1)) })
    type(1, 3, '5')
    expect(await store.save('')).toBe(false)
    expect(now().refused).toHaveProperty('error')
    await store.save('')
    type(1, 3, '6')
    expect(await store.save('')).toBe(true)
    expect(now().refused).toBeNull()
    expect(saves.map(({ key }) => key === saves[0]!.key)).toEqual([true, true, true, false])
    expect(saves.map(({ body: { base } }) => base)).toEqual([1, 1, 1, 2])
    expect([now().base.version, now().isChanged, now().both, now().brought, cells()[1]!.endsWith('| 6')]).toEqual([3, false, [], null, true])
  })

  test('a lost answer, and everything taken back before the next press: that is a version too', async () => {
    const { store, saves, now, type, cells } = setUp({ save: (_, count) => (count < 2 ? errorAnswer(500, 'internal') : saved(count)) })
    const before = cells()[1]
    type(1, 3, '5')
    await store.save('')
    type(1, 3, before!.split(' | ').at(-1)!)
    expect(now().isChanged).toBe(false)
    type(1, 3, '9')
    expect(await store.save('')).toBe(true)
    expect([saves.length, now().both, cells()[1]!.endsWith('| 9')]).toEqual([3, [], true])
  })

  test('the page is opened again after a lost answer: what was written further is a change of the version that the save has made', async () => {
    const keeper = new Keeper()
    const { store, saves, type } = setUp({ save: () => errorAnswer(500, 'internal'), keeper })
    type(1, 3, '5')
    await store.save('')
    type(1, 3, '6')
    store.close()
    await Bun.sleep(5)
    const [kept] = [...keeper.drafts.values()]
    const later = setUp({ keeper, base: madeUp(2, saves[0]!.body.files[0]!.content) })
    later.store.goOnWith(kept!)
    expect([later.now().both, later.now().isChanged, later.cells()[1]!.endsWith('| 6')]).toEqual([[], true, true])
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

describe('other columns, and other names', () => {
  const FLOW = 'workflows/pay.yaml'
  const TEST = 'tests/large.yaml'
  const FLOW_TEXT = `id: pay
title: Pay
steps:
  # who has to look at it
  - { id: who, title: Who?, kind: rule, rule: who-approves, with: { country: DE, amount: "\${input.total}" } }
  - { id: tell, title: Tell, kind: ask, to: "role:lead", question: "\${steps.who.output.by} \${steps.who.output.days}" }
`
  const TEST_TEXT = `id: large
title: A large one
description: The row "large" decides.
rule: who-approves
input: { country: DE, amount: "5000.00" }
expect: { output: ["\${output.by} == 'finance'"] }
`
  const with_ = (rule: string) => ({ [PATH]: rule, [FLOW]: FLOW_TEXT, [TEST]: TEST_TEXT })
  const change = ({ store, now }: ReturnType<typeof setUp>, name: string, next: Partial<ColumnSaid>) => {
    const { columns, draft } = now()
    const place = columns.findIndex((column) => column.name === name)
    store.change(changeColumn(columns, draft, place, { ...columns[place]!, ...next }))
  }
  const VIP: ColumnSaid = { kind: 'input', name: 'vip', schema: { type: 'boolean' }, isRequired: true }
  const contents = ({ body: { files } }: { body: Required<StudioSave> }) => Object.fromEntries(files.map(({ path, content }) => [path, content]))

  test('new names go into the steps and the tests in the same version, and each step back takes one back', async () => {
    const all = setUp({ packages: { 1: with_(FILE) } })
    const { store, saves, now } = all
    change(all, 'amount', { name: 'sum' })
    change(all, 'by', { name: 'approver' })
    store.change(renameRow(now().draft, 1, 'from-1000'))
    expect(now().columns.map(({ name }) => name)).toEqual(['country', 'sum', 'approver', 'days'])
    store.undo()
    store.undo()
    expect([now().columns.map(({ name }) => name), now().draft.rows[1]!.id]).toEqual([['country', 'sum', 'by', 'days'], 'large'])
    store.redo()
    store.redo()
    expect(await store.save('names')).toBe(true)
    const texts = contents(saves[0]!)
    expect(Object.keys(texts)).toEqual([PATH, FLOW, TEST])
    expect(texts[FLOW]).toBe(FLOW_TEXT.replace('amount: "${input.total}"', 'sum: "${input.total}"').replace('output.by', 'output.approver'))
    expect(texts[TEST]).toBe(TEST_TEXT.replace('row "large"', 'row "from-1000"').replace('amount:', 'sum:').replace('output.by', 'output.approver'))
    expect(texts[PATH]).toContain('  # the large ones\n')
    expect(texts[PATH]).toContain('- id: from-1000\n')
    expect(texts[PATH]).toContain('sum: { type: string, format: decimal, currency: EUR, minimum: "0.00" }')
    expect(texts[PATH]).toContain('state: draft')
    expect(texts[PATH]).not.toMatch(/amount|by: |approved/)
    // nothing of it is a change any more
    expect([now().isChanged, now().draft.columns, now().draft.rows[1]!.was, now().columns.map(({ name }) => name)]).toEqual([false, undefined, undefined, ['country', 'sum', 'approver', 'days']])
  })

  test('without another name only the rule is saved, and a new result keeps it from being saved until it is written', async () => {
    const { store, saves, now, type } = setUp()
    const { columns, draft } = now()
    store.change(addColumn(columns, addColumn(columns, draft, VIP).draft, { kind: 'output', name: 'note', schema: { type: 'string' }, isRequired: true }).draft)
    expect(await store.save('')).toBe(false)
    for (const row of [0, 1, 2]) type(row, now().columns.findIndex(({ name }) => name === 'note'), 'x')
    expect(await store.save('')).toBe(true)
    expect(Object.keys(contents(saves[0]!))).toEqual([PATH])
    expect(contents(saves[0]!)[PATH]).toContain('vip: { type: boolean }')
  })

  test('somebody saved a row meanwhile: it is brought in before the save, because the server would join it with the old name', async () => {
    const theirs = FILE.replace('    # the large ones\n', '    - { id: tiny, when: { amount: { less: "1.00" } }, then: { by: team } }\n    # the large ones\n').replace('less: "1000.00"', 'at_least: "1.00", less: "1000.00"')
    const all = setUp({ packages: { 2: with_(theirs) }, newest: () => 2, save: () => saved(3) })
    change(all, 'amount', { name: 'sum' })
    expect(await all.store.save('')).toBe(true)
    expect(all.saves.map(({ body }) => body.base)).toEqual([2])
    const text = contents(all.saves[0]!)[PATH]!
    expect(text).toContain('{ id: tiny, when: { sum: { less: "1.00" } }, then: { by: team } }')
    expect(text).not.toContain('amount')
    expect(Object.keys(contents(all.saves[0]!))).toEqual([PATH, FLOW, TEST])
  })

  test('somebody changed another file: the names go into the file as it is now', async () => {
    const newer = { ...with_(FILE), [FLOW]: FLOW_TEXT.replace('title: Pay', 'title: Pay it') }
    const all = setUp({ packages: { 2: newer }, newest: () => 2, save: () => saved(3) })
    change(all, 'by', { name: 'approver' })
    expect(await all.store.save('')).toBe(true)
    expect(contents(all.saves[0]!)[FLOW]).toContain('title: Pay it')
    expect(all.now().brought).toBeNull()
  })

  test('the version of the table was put together with others: the table and the names go into the newest one', async () => {
    const newer = { ...with_(FILE), [FLOW]: FLOW_TEXT.replace('title: Pay', 'title: Pay it') }
    // The first look at the newest number still says 1, so that the page finds out only when it reads its own version
    let looks = 0
    const all = setUp({ packages: { 1: putTogether(7), 9: newer }, newest: () => (looks++ === 0 ? 1 : 9), save: () => saved(10) })
    change(all, 'by', { name: 'approver' })
    expect(await all.store.save('')).toBe(true)
    expect(all.saves.map(({ body }) => body.base)).toEqual([9])
    expect(contents(all.saves[0]!)[FLOW]).toContain('title: Pay it')
    expect(contents(all.saves[0]!)[PATH]).toContain('approver')
  })

  test('both changed one column: what the other person wrote holds, and the page can say so', async () => {
    const theirs = FILE.replace('country: { type: string,', 'country: { type: string, title: Land,')
    const all = setUp({ packages: { 2: theirs }, newest: () => 2, save: () => saved(3) })
    change(all, 'country', { schema: { type: 'string', title: 'State' } })
    all.type(0, 2, 'finance')
    expect(await all.store.save('')).toBe(true)
    expect(contents(all.saves[0]!)[PATH]).toContain('title: Land')
  })

  test('a column that both changed is named while there is something to decide', async () => {
    const theirs = FILE.replace('country: { type: string,', 'country: { type: string, title: Land,').replace('days: 3', 'days: 8')
    const all = setUp({ packages: { 2: theirs }, newest: () => 2 })
    change(all, 'country', { schema: { type: 'string', title: 'State' } })
    all.type(1, 3, '5')
    expect(await all.store.save('')).toBe(false)
    expect([all.now().gaveWay, all.now().both]).toEqual([['Land'], [{ row: 'large', column: 3, theirs: '8' }]])
    expect(all.saves).toHaveLength(0)
  })

  test('without a column, its cells go from the file, and this browser keeps a table with other columns', async () => {
    const keeper = new Keeper()
    const first = setUp({ keeper })
    first.store.change(removeColumn(first.now().columns, first.now().draft, 3))
    first.store.close()
    await new Promise((resolve) => setTimeout(resolve))
    const { store, now, saves } = setUp({ keeper })
    await store.open()
    store.goOnWith(now().kept[0]!)
    expect(now().columns.map(({ name }) => name)).toEqual(['country', 'amount', 'by'])
    expect(await store.save('')).toBe(true)
    expect(contents(saves[0]!)[PATH]).not.toContain('days')
  })
})

describe('a table that no version has yet', () => {
  const files = new Map([[filePath('manifest'), new TextEncoder().encode('format: nexgile.agents/v1\nname: x\nversion: "0.1.0"\ntitle: X\nowner: role:finance-head\n')]])
  const fresh = (id = 'who-pays') => ({ version: 1, ...newTable(id, { title: 'Who pays: we or "they"?', saidBy: 'Handbook, page 4', files, day: '2026-12-25' }) })
  const LARGE: ColumnSaid = { kind: 'input', name: 'isLarge', schema: { type: 'boolean', title: 'Large?' }, isRequired: true }
  const PAYS: ColumnSaid = { kind: 'output', name: 'pays', schema: { type: 'string', enum: ['we', 'they'] }, isRequired: true }
  const fill = ({ store, now, type }: ReturnType<typeof setUp>) => {
    store.change(addColumn(now().columns, now().draft, LARGE).draft)
    store.change(addColumn(now().columns, now().draft, PAYS).draft)
    type(0, 0, 'yes')
    type(0, 1, 'we')
    type(1, 0, 'no')
    type(1, 1, 'they')
  }

  test('it is no change before it has a column, cannot be saved without a result and a row, and then gets its file', async () => {
    const all = setUp({ base: fresh() })
    const { store, now, saves } = all
    expect([now().isChanged, now().columns, now().draft.rows]).toEqual([false, [], []])
    store.change(addColumn([], now().draft, LARGE).draft)
    expect([now().isChanged, await store.save('')]).toEqual([true, false])
    store.undo()
    expect(now().isChanged).toBe(false)
    fill(all)
    expect(await store.save('A new one')).toBe(true)
    expect(saves.map(({ body }) => [body.base, body.files.map(({ path }) => path)])).toEqual([[1, ['ontology/rules/who-pays.yaml']]])
    const { content } = saves[0]!.body.files[0]!
    const read = readPackage(new Map([['ontology/rules/who-pays.yaml', new TextEncoder().encode(content!)]]))
    expect(read.package.broken.size).toBe(0)
    expect(read.package.model.rules['who-pays']).toEqual({
      id: 'who-pays', title: 'Who pays: we or "they"?',
      input: { type: 'object', properties: { isLarge: { type: 'boolean', title: 'Large?' } }, required: ['isLarge'] },
      output: { type: 'object', properties: { pays: { type: 'string', enum: ['we', 'they'] } }, required: ['pays'] },
      table: { rows: [{ id: 'row-1', when: { isLarge: true }, then: { pays: 'we' } }, { id: 'row-2', when: { isLarge: false }, then: { pays: 'they' } }] },
      state: 'draft', source: { kind: 'person', ref: 'Handbook, page 4' }, owner: 'role:finance-head', valid: { from: '2026-12-25', until: null },
    })
    // from here on it is a table like any other
    expect([now().isChanged, isNew(now().base), now().saved]).toEqual([false, false, { version: 2, joined: false }])
    all.type(0, 1, 'they')
    expect(await store.save('')).toBe(true)
    expect(saves[1]!.body.files[0]!.content).toContain('we')
  })

  test('a project without somebody responsible, or with a name that is none, still gets a file that can be read', () => {
    for (const owner of ['', 'owner: Finance\n']) {
      const { rule } = newTable('x', { title: 'X', saidBy: 'Maja', files: new Map([[filePath('manifest'), new TextEncoder().encode(`name: x\n${owner}`)]]), day: '2026-12-25' })
      expect(rule.owner).toBe('role:owner')
    }
  })

  test('others saved something else meanwhile: that is no question', async () => {
    const all = setUp({ base: fresh(), newest: () => 5, save: () => saved(6) })
    fill(all)
    all.store.follow({ ...fresh(), version: 5 })
    expect(await all.store.save('')).toBe(true)
    expect(all.saves[0]!.body.base).toBe(5)
    expect(all.now().brought).toBeNull()
  })

  test('the version of the page was put together with others: it goes onto the newest one', async () => {
    const all = setUp({ base: fresh(), packages: { 5: FILE }, save: (_, count) => (count === 1 ? conflict(5) : saved(6)) })
    fill(all)
    expect(await all.store.save('')).toBe(true)
    expect(all.saves.map(({ body }) => body.base)).toEqual([1, 5])
    expect([all.now().refused, all.now().isChanged]).toEqual([null, false])
  })
  test('a rule with this id that has no table, or that nobody can read, is taken too', async () => {
    for (const text of ['id: who-pays\ntitle: By hand\n', 'id: [']) {
      const all = setUp({ base: fresh(), packages: { 2: { 'ontology/rules/who-pays.yaml': text } }, save: () => conflict(2) })
      fill(all)
      expect(await all.store.save('')).toBe(false)
      expect([all.now().refused, all.saves.length]).toEqual(['taken', 1])
    }
  })

  test('somebody else made a rule with this id: nothing of theirs is written over, and the table goes on under another id', async () => {
    const keeper = new Keeper()
    const all = setUp({ base: fresh('who-approves'), packages: { 2: FILE }, keeper, save: () => conflict(2) })
    fill(all)
    all.store.keepNow()
    expect(await all.store.save('')).toBe(false)
    expect([all.now().refused, all.saves.length, all.now().draft.rows.length]).toEqual(['taken', 1, 2])
    const next = all.store.handOver('who-approves-2')
    expect([all.now().isChanged, all.now().canUndo, all.now().columns]).toEqual([false, false, []])
    all.store.close()
    await new Promise((resolve) => setTimeout(resolve))
    expect(keeper.drafts.size).toBe(0)

    const other = setUp({ base: fresh('who-approves-2'), keeper, save: () => saved(3) })
    await other.store.open(next)
    expect(other.now().draft.rows).toHaveLength(2)
    expect(await other.store.save('')).toBe(true)
    expect(other.saves[0]!.body.files.map(({ path }) => path)).toEqual(['ontology/rules/who-approves-2.yaml'])
    expect(other.saves[0]!.body.files[0]!.content).toContain('id: who-approves-2')
  })

  test('a closed tab loses nothing of it', async () => {
    const keeper = new Keeper()
    const first = setUp({ base: fresh(), keeper })
    fill(first)
    first.store.close()
    await new Promise((resolve) => setTimeout(resolve))
    const [kept] = await keeper.list()
    expect([kept!.table!.rule, kept!.table!.text, kept!.table!.head!.title]).toEqual(['who-pays', '', 'Who pays: we or "they"?'])
    // three other versions later
    const second = setUp({ base: { version: 4, rule: kept!.table!.head!, text: '' }, keeper, save: () => saved(5) })
    await second.store.open(kept)
    expect([second.now().isChanged, second.now().kept, second.now().base.version]).toEqual([true, [], 4])
    expect(await second.store.save('')).toBe(true)
    await new Promise((resolve) => setTimeout(resolve))
    expect(keeper.drafts.size).toBe(0)
  })

  test('another id ends with a number, is not longer than an id can be, and is free', () => {
    const files = new Map(['a-2', 'a-3'].map((id) => [`ontology/rules/${id}.yaml`, new Uint8Array()]))
    expect([otherId('a', files), otherId('b', files), otherId(`${'x'.repeat(61)}-yz`, files)]).toEqual(['a-4', 'b-2', `${'x'.repeat(61)}-2`])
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
