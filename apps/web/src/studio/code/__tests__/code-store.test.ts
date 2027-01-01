/** The changes that somebody makes in the code editor (STU-6), and how they become a version while other people save too. */
import { describe, expect, test } from 'bun:test'
import { isNoText, type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import type { StudioSave, StudioSaveConflict } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { reasonOf } from '../../../shell/errors'
import { createWebPlatformClient } from '../../../shell/platform'
import { CodeStore, textNow, textOf } from '../code-store'
import { groupsOf } from '../file-groups'
import { lockedOf } from '../../studio-errors'
import type { DraftKeeper, KeptDraft } from '../kept-drafts'

const AT = '2026-12-25T09:00:00.000Z'
const HEAD = 'agent-package.yaml'
const REFUND = 'workflows/refund.yaml'
const ALL = 'policies/all.cedar'
const OLD = { [HEAD]: 'title: Refunds\n', [REFUND]: 'id: refund\r\ntitle: Refund\r\n', [ALL]: '\uFEFFpermit (principal, action, resource);\n' }
const encoder = new TextEncoder()
const bytes = (files: Record<string, string>): PackageFiles => new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]))
const written = (files: PackageFiles) => Object.fromEntries([...files].map(([path, content]) => [path, new TextDecoder('utf-8', { ignoreBOM: true }).decode(content)]))

/** What this browser keeps, in memory. */
class Keeper implements DraftKeeper {
  readonly drafts = new Map<string, KeptDraft>()
  readonly held = new Set<string>()
  refuses = false
  isClosed = false
  private check() { if (this.refuses) throw new Error('quota') }
  async list() { this.check(); return [...this.drafts.values()].filter(({ id }) => !this.held.has(id)).sort((a, b) => b.at - a.at) }
  async keep(draft: Omit<KeptDraft, 'userId' | 'orgId' | 'projectId'>) { this.check(); this.drafts.set(draft.id, { userId: 'olivia', orgId: IDS.acme, projectId: IDS.created, ...draft }) }
  async forget(id: string) { this.check(); this.drafts.delete(id) }
  hold(id: string) { this.held.add(id); return () => { this.held.delete(id) } }
  close() { this.isClosed = true }
}

const version = (number: number, more: object = {}) => ({ version: number, madeBy: 'person', author: null, at: AT, message: '', basedOn: number - 1 || null, joined: false, restoredFrom: null, files: 1, sizeBytes: 1, changedFiles: 1, previous: number - 1 || null, standsFor: 1, withOthers: false, ...more })
const saved = (number: number, more: object = {}): Answer => ({ status: 201, body: { saved: true, version: version(number), joined: null, ...more } })

function setUp({ save = () => saved(2), packages = {} as Record<number, Record<string, string>>, files = OLD as Record<string, string>, keeper = new Keeper(), flush = () => {} } = {} as { flush?: () => void; save?: (body: StudioSave) => Answer | Promise<Answer>; packages?: Record<number, Record<string, string> | Answer>; files?: Record<string, string>; keeper?: Keeper }) {
  const saves: { body: StudioSave; key: string | undefined }[] = []
  const { fetch } = fakeFetch(async ({ method, path, body, headers }) => {
    if (method === 'POST') {
      saves.push({ body: body as StudioSave, key: (headers as Record<string, string>)['idempotency-key'] })
      return save(body as StudioSave)
    }
    const number = Number(/versions\/(\d+)\/package$/.exec(path)![1])
    if (typeof packages[number]!.status === 'number') return packages[number] as Answer
    return { status: 200, body: { version: number, files: Object.entries(packages[number]!).map(([file, content]) => ({ path: file, content, sizeBytes: 1, sha256: '0'.repeat(64), since: 1 })) } }
  })
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const store = new CodeStore({ client, orgId: IDS.acme, projectId: IDS.created, keeper, now: () => 7, flush }, { version: 1, files: bytes(files) })
  return { store, saves, keeper, now: () => store.getSnapshot() }
}
const changesOf = (store: CodeStore) => Object.fromEntries(store.getSnapshot().changes)

describe('changing files', () => {
  test('a text, a new file and a deleted one are changes; what the version says already is none', () => {
    const { store, now } = setUp()
    store.change(HEAD, 'title: Refunds 2\n')
    store.change('agents/helper.yaml', '')
    store.change(ALL, null)
    expect(changesOf(store)).toEqual({ [HEAD]: 'title: Refunds 2\n', 'agents/helper.yaml': '', [ALL]: null })
    expect(Object.keys(written(now().files)).sort()).toEqual([HEAD, 'agents/helper.yaml', REFUND].sort())
    store.change(HEAD, 'title: Refunds\n')
    store.change('agents/helper.yaml', null)
    store.change(ALL, 'permit (principal, action, resource);\n')
    expect(changesOf(store)).toEqual({})
    expect(now().files).toBe(now().base.files)
  })

  test('the line ends and the byte order mark of a file stay', () => {
    const { store, now } = setUp()
    expect(textOf(now().files, REFUND)).toBe('id: refund\ntitle: Refund\n')
    store.change(REFUND, 'id: refund\ntitle: Refund 2\n')
    store.change(ALL, 'forbid (principal, action, resource);\n')
    expect(written(now().files)).toEqual({ ...OLD, [REFUND]: 'id: refund\r\ntitle: Refund 2\r\n', [ALL]: '\uFEFFforbid (principal, action, resource);\n' })
    // The next change leaves the bytes of the others alone
    const before = now().files.get(REFUND)
    store.change(HEAD, 'title: x\n')
    expect(now().files.get(REFUND)).toBe(before!)
  })

  test('the list has the files by their kind, a new one and a deleted one with their mark, and what the app does not know', () => {
    const { store, now } = setUp({ files: { ...OLD, 'notes.txt': 'x', 'workflows/arrival.yaml': '' } })
    store.change('workflows/zoo.yaml', '')
    store.change(REFUND, 'x')
    store.change('workflows/arrival.yaml', null)
    expect(groupsOf(now().base.files, now().changes)).toEqual([
      { name: 'package', files: [{ path: HEAD, name: HEAD, mark: null }] },
      { name: 'workflows', files: [{ path: 'workflows/arrival.yaml', name: 'arrival', mark: 'deleted' }, { path: REFUND, name: 'refund', mark: 'changed' }, { path: 'workflows/zoo.yaml', name: 'zoo', mark: 'new' }] },
      { name: 'policies', files: [{ path: ALL, name: 'all', mark: null }] },
      { name: 'other', files: [{ path: 'notes.txt', name: 'notes.txt', mark: null }] },
    ])
  })
})

describe('saving', () => {
  test('all changes are one version, with the bytes that a file has, and nothing is read again', async () => {
    const { store, saves, now } = setUp()
    store.change(REFUND, 'id: refund\ntitle: Refund 2\n')
    store.change(HEAD, null)
    expect(await store.save('Two things')).toBe(true)
    expect(saves[0]!.body).toEqual({ base: 1, message: 'Two things', files: [{ path: REFUND, content: 'id: refund\r\ntitle: Refund 2\r\n' }], deleted: [HEAD] })
    expect([now().base.version, now().changes.size, now().saved, now().newer]).toEqual([2, 0, { version: 2, joined: false, nothingNew: false }, null])
    expect(written(now().base.files)).toEqual({ [REFUND]: 'id: refund\r\ntitle: Refund 2\r\n', [ALL]: OLD[ALL] })
    // The page reads version 2 itself a moment later, and that is no news
    store.follow({ version: 2, files: now().base.files })
    expect(now().newer).toBeNull()
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(1)
  })

  test('what a lock refused can be saved somewhere else: the same changes, as they are now, and nothing is sent for it', async () => {
    const lock = { id: IDS.beta, path: '', reason: 'The audit', by: null, at: AT, version: 1, until: null, ended: null }
    const { store, saves, now } = setUp({ save: () => errorAnswer(409, 'conflict', { reason: 'locked', lock, files: [REFUND], total: 1 }) })
    store.change(REFUND, 'id: refund\ntitle: Refund 2\n')
    store.change(HEAD, null)
    expect(await store.save('Two things', { named: true })).toBe(false)
    expect(lockedOf(now().refused)?.lock.reason).toBe('The audit')
    store.change('policies/new.cedar', 'forbid (principal, action, resource);\n')
    expect(store.toSave('Two things')).toEqual({
      ...saves[0]!.body, named: undefined, files: [...saves[0]!.body.files!, { path: 'policies/new.cedar', content: 'forbid (principal, action, resource);\n' }],
    } as StudioSave)
    expect([saves.length, now().changes.size, now().base.version]).toEqual([1, 3, 1])
  })

  test('two presses are one save, and a press after a lost answer is the same one again', async () => {
    let isLost = true
    const { store, saves } = setUp({ save: () => (isLost ? errorAnswer(500, 'internal') : saved(2)) })
    store.change(HEAD, 'x: 1\n')
    const both = await Promise.all([store.save(''), store.save('')])
    expect(both).toEqual([false, false])
    expect(saves.map(({ key }) => key)).toEqual([saves[0]!.key])
    expect(store.getSnapshot().refused).not.toBeNull()
    isLost = false
    await store.save('')
    expect(saves[1]!.key).toBe(saves[0]!.key!)
    store.change(HEAD, 'x: 2\n')
    await store.save('')
    expect(saves[2]!.key).not.toBe(saves[0]!.key)
  })

  test('what is typed, taken back and deleted while a save is on its way is a change of the new version', async () => {
    let answer!: (answer: Answer) => void
    const { store, now, saves } = setUp({ save: () => new Promise<Answer>((resolve) => { answer = resolve }) })
    store.change(HEAD, 'title: A\n')
    store.change(REFUND, 'id: other\n')
    store.change('agents/new.yaml', 'id: new\n')
    const saving = store.save('')
    await Bun.sleep(0)
    store.change(HEAD, 'title: AB\n')
    store.change(REFUND, 'id: refund\ntitle: Refund\n')
    store.change('agents/new.yaml', null)
    answer(saved(2))
    expect(await saving).toBe(true)
    expect(now().base.version).toBe(2)
    expect(changesOf(store)).toEqual({ [HEAD]: 'title: AB\n', [REFUND]: 'id: refund\ntitle: Refund\n', 'agents/new.yaml': null })
    void store.save('')
    await Bun.sleep(0)
    expect(saves[1]!.body).toMatchObject({ base: 2, deleted: ['agents/new.yaml'] })
  })

  test('others saved meanwhile: the joined version is read, and what is typed meanwhile is a change of it', async () => {
    const joined = { ...OLD, [HEAD]: 'title: mine\n', [ALL]: 'theirs' }
    const { store, now } = setUp({ save: () => saved(3, { joined: { from: 2, to: 2, files: [HEAD] } }), packages: { 3: joined } })
    store.change(HEAD, 'title: mine\n')
    store.follow({ version: 2, files: bytes({ ...OLD, [ALL]: 'theirs' }) })
    expect([now().base.version, now().newer]).toEqual([1, 2])
    await store.save('')
    expect([now().base.version, now().newer, now().saved]).toEqual([3, null, { version: 3, joined: true, nothingNew: false }])
    expect(written(now().files)).toEqual(joined)

    let answer!: (answer: Answer) => void
    const other = setUp({ save: () => new Promise<Answer>((resolve) => { answer = resolve }), packages: { 3: joined } })
    other.store.change(HEAD, 'title: mine\n')
    const saving = other.store.save('')
    await Bun.sleep(0)
    other.store.change(HEAD, 'title: mine too\n')
    answer(saved(3, { joined: { from: 2, to: 2, files: [HEAD] } }))
    expect(await saving).toBe(true)
    // and not of the one before: the next save would meet the person's own words there, as if somebody else had written them
    expect([other.now().base.version, other.now().newer, other.now().toDecide.size]).toEqual([3, null, 0])
    expect(changesOf(other.store)).toEqual({ [HEAD]: 'title: mine too\n' })
  })

  test('a save whose answer never came goes first, as it was, and then what was changed since', async () => {
    let answers: Answer[] = [errorAnswer(500, 'internal'), saved(2), saved(3)]
    const { store, saves, now } = setUp({ save: () => answers.shift()! })
    store.change(HEAD, 'x: 1\n')
    store.change(ALL, null)
    expect(await store.save('First', { named: true })).toBe(false)
    expect([now().unanswered?.key, now().refused === null]).toEqual([saves[0]!.key, false])
    store.change(HEAD, 'x: 2\n')
    store.change(ALL, OLD[ALL].slice(1))
    expect(await store.save('Second', { named: true })).toBe(true)
    expect(saves.map(({ body: { base, message, files, deleted } }) => [base, message, files!.map(({ content }) => content), deleted])).toEqual([
      [1, 'First', ['x: 1\n'], [ALL]], [1, 'First', ['x: 1\n'], [ALL]], [2, 'Second', ['x: 2\n', OLD[ALL].slice(1)], []],
    ])
    expect([saves[1]!.key === saves[0]!.key, saves[2]!.key === saves[0]!.key]).toEqual([true, false])
    expect([now().base.version, now().changes.size, now().unanswered, now().refused]).toEqual([3, 0, null, null])

    // refused after all: it is no version, and everything is one save
    answers = [errorAnswer(500, 'internal'), errorAnswer(409, 'conflict', { reason: 'locked' }), saved(4)]
    store.change(HEAD, 'x: 3\n')
    await store.save('')
    store.change(REFUND, 'id: x\n')
    expect(await store.save('Both')).toBe(true)
    expect(saves.at(-1)!.body).toMatchObject({ base: 3, message: 'Both', files: [{ content: 'x: 3\n' }, { content: 'id: x\r\n' }] })
  })

  test('without a network nothing has left the computer: all that was written meanwhile is one version, and a save that may have arrived before is still asked for first', async () => {
    const answers: Answer[] = [errorAnswer(500, 'internal'), errorAnswer(500, 'internal'), saved(2), errorAnswer(500, 'internal'), errorAnswer(500, 'internal'), saved(3), saved(4)]
    const { store, saves, now } = setUp({ save: () => answers.shift()! })
    const known = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    const network = (isThere: boolean) => Object.defineProperty(navigator, 'onLine', { value: isThere, configurable: true })
    try {
      network(false)
      store.change(HEAD, 'x: 1\n')
      expect([await store.save('First'), now().unanswered, now().refused === null]).toEqual([false, null, false])
      store.change(HEAD, 'x: 2\n')
      expect([await store.save('Second'), now().unanswered]).toEqual([false, null])
      network(true)
      expect([await store.save('All'), now().base.version, now().changes.size]).toEqual([true, 2, 0])
      expect(saves.map(({ body: { message } }) => message)).toEqual(['First', 'Second', 'All'])

      // the line breaks while it is on its way, and only then the computer knows that there is none
      store.change(HEAD, 'x: 3\n')
      await store.save('Third')
      const { key } = saves.at(-1)!
      network(false)
      store.change(HEAD, 'x: 4\n')
      await store.save('Fourth')
      expect([saves.at(-1)!.key, now().unanswered?.key]).toEqual([key, key])
      network(true)
      expect([await store.save('Fourth'), now().base.version, now().unanswered]).toEqual([true, 4, null])
      expect(saves.slice(-2).map(({ body: { message } }) => message)).toEqual(['Third', 'Fourth'])
    } finally {
      if (known) Object.defineProperty(navigator, 'onLine', known)
      else delete (navigator as { onLine?: boolean }).onLine
    }
  })

  test('the same changes with another message are one save with that message, and not the one that got lost', async () => {
    const answers: Answer[] = [errorAnswer(500, 'internal'), saved(2)]
    const { store, saves } = setUp({ save: () => answers.shift()! })
    store.change(HEAD, 'x: 1\n')
    await store.save('Frist')
    expect(await store.save('First')).toBe(true)
    expect(saves.map(({ body: { message } }) => message)).toEqual(['Frist', 'First'])
    expect(saves[1]!.key).not.toBe(saves[0]!.key)
  })

  test('bringing in a newer version that is the save whose answer never came asks about nothing', async () => {
    const answers: Answer[] = [errorAnswer(500, 'internal'), saved(2)]
    const { store, now, saves } = setUp({ save: () => answers.shift()! })
    store.change(HEAD, 'x: 1\n')
    await store.save('')
    store.change(HEAD, 'x: 2\n')
    store.follow({ version: 2, files: bytes({ ...OLD, [HEAD]: 'x: 1\n' }) })
    expect(now().newer).toBe(2)
    await store.bringIn()
    expect([now().base.version, now().newer, now().toDecide.size, changesOf(store), saves.length]).toEqual([2, null, 0, { [HEAD]: 'x: 2\n' }, 2])
  })

  test('without a network it can still be brought in, and is asked about', async () => {
    const { store, now } = setUp({ save: () => errorAnswer(500, 'internal') })
    store.change(HEAD, 'x: 1\n')
    await store.save('')
    store.change(HEAD, 'x: 2\n')
    store.follow({ version: 2, files: bytes({ ...OLD, [HEAD]: 'x: 1\n' }) })
    await store.bringIn()
    expect([now().base.version, now().toDecide.size, now().unanswered]).toEqual([2, 1, null])
  })

  test('who takes everything back after a lost answer sees what the project has, where nothing is saved by itself', async () => {
    const { store, now } = setUp({ save: () => errorAnswer(500, 'internal') })
    store.change(HEAD, 'x: 1\n')
    await store.save('')
    store.change(HEAD, 'title: Refunds\n')
    store.follow({ version: 2, files: bytes({ ...OLD, [HEAD]: 'x: 1\n' }) })
    expect([now().base.version, now().unanswered, textOf(now().files, HEAD)]).toEqual([2, null, 'x: 1\n'])
  })

  test('nothing new: the version stays, and the changes are none any more', async () => {
    const { store, now } = setUp({ save: () => ({ status: 200, body: { saved: false, version: version(2), joined: null } }), packages: { 2: { ...OLD, [HEAD]: 'title: same\n' } } })
    store.change(HEAD, 'title: same\n')
    expect(await store.save('')).toBe(true)
    expect([now().base.version, now().changes.size, now().saved]).toEqual([2, 0, { version: 2, joined: false, nothingNew: true }])
  })

  test('a refused save keeps everything as it was', async () => {
    const { store, now } = setUp({ save: () => errorAnswer(409, 'conflict', { reason: 'same_place_changed', base: 1, currentVersion: 2, conflicts: [], total: 1 } satisfies StudioSaveConflict) })
    store.change(HEAD, 'title: mine\n')
    expect(await store.save('')).toBe(false)
    expect(reasonOf(now().refused)).toBe('same_place_changed')
    expect([now().base.version, now().saving, changesOf(store)]).toEqual([1, false, { [HEAD]: 'title: mine\n' }])
  })

  test('a file that nobody can read is not sent, and is named with its line, by this page or by the server', async () => {
    const { store, saves, now } = setUp({ save: () => errorAnswer(400, 'validation_failed', { reason: 'files', files: [{ file: ALL, code: 'not_text', message: 'It has a NUL character.', line: 2 }], total: 1 }) })
    store.change(HEAD, 'title: x\n\tb: 1\n')
    store.change('no/such/place.yaml', 'x: 1\n')
    store.change(ALL, 'x'.repeat(1024 * 1024 + 1))
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(0)
    expect(now().unreadable.map(({ file, line }) => [file, line])).toEqual([[HEAD, 2], ['no/such/place.yaml', undefined], [ALL, undefined]])
    // The person still sees what they wrote in it
    expect([textNow(now(), ALL)?.length, textNow(now(), HEAD), textNow(now(), 'nowhere')]).toEqual([1024 * 1024 + 1, now().changes.get(HEAD)!, undefined])
    // A repaired file is off the list at once
    store.change(HEAD, 'title: x\n')
    expect(now().unreadable).toHaveLength(2)
    store.change('no/such/place.yaml', null)
    store.change(ALL, 'permit\n\0\n')
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(1)
    expect([now().unreadable, now().refused]).toEqual([[expect.objectContaining({ file: ALL, line: 2 })], null])
  })
})

describe('both changed the same', () => {
  const FLOW = 'id: refund\ntitle: Refund\n\nsteps:\n  - id: a\n    title: First\n  - id: b\n    title: Second\ndeadline: 1h\n'
  const files = { ...OLD, [REFUND]: FLOW }
  const refusedBy = (number: number) => errorAnswer(409, 'conflict', { reason: 'same_place_changed', base: 1, currentVersion: number, conflicts: [], total: 1 } satisfies StudioSaveConflict)
  const theirs = FLOW.replace('First', 'Theirs').replace('1h', '2h')
  const mine = FLOW.replace('First', 'Mine').replace('Second', 'Also mine')
  const both = FLOW.replace('First', 'Mine').replace('Second', 'Also mine').replace('1h', '2h')
  /** What the person sees at each place to decide: their words, and those of the other one. */
  const placesOf = ({ getSnapshot }: CodeStore, path = REFUND) => {
    const about = getSnapshot().toDecide.get(path)
    return about?.kind === 'places' ? about.places.map(({ from, to, theirs }) => [textOf(getSnapshot().files, path)!.slice(from, to), theirs]) : about
  }

  test('their other changes are in the text, the place is asked about, and only then something is saved', async () => {
    const { store, saves, now } = setUp({ files, packages: { 3: { ...files, [REFUND]: theirs, 'agents/new.yaml': 'id: new\n' } }, save: ({ base }) => (base === 1 ? refusedBy(3) : saved(4)) })
    store.change(REFUND, mine)
    expect(await store.save('Mine')).toBe(false)
    expect([now().base.version, now().newer, now().saving, now().refused, now().brought]).toEqual([3, null, false, null, { from: 1, to: 3 }])
    expect(textOf(now().files, REFUND)).toBe(both)
    expect(textOf(now().files, 'agents/new.yaml')).toBe('id: new\n')
    expect(placesOf(store)).toEqual([['    title: Mine\n', '    title: Theirs\n']])
    // Not before it is decided
    expect(await store.save('Mine')).toBe(false)
    expect(saves).toHaveLength(1)
    store.change(REFUND, both, [])
    expect(now().toDecide.size).toBe(0)
    expect(now().brought).not.toBeNull()
    expect(await store.save('Mine')).toBe(true)
    expect(saves[1]!.body).toEqual({ base: 3, message: 'Mine', files: [{ path: REFUND, content: both }], deleted: [] })
    expect([now().base.version, now().changes.size, now().brought]).toEqual([4, 0, null])
  })

  test('it says when a person wrote the message, also in the save after somebody else was faster, and not for a message that is empty', async () => {
    const { store, saves } = setUp({ files: { [HEAD]: 'title: x\n', [REFUND]: 'id: refund\n' }, packages: { 3: { [HEAD]: 'title: y\n', [REFUND]: 'id: refund\n' } }, save: ({ base }) => (base === 1 ? refusedBy(3) : saved(base + 1)) })
    store.change(REFUND, 'id: refund\ntitle: Refund\n')
    expect(await store.save('The board asked for it', { named: true })).toBe(true)
    expect(saves.map(({ body: { base, message, named } }) => [base, message, named])).toEqual([[1, 'The board asked for it', true], [3, 'The board asked for it', true]])
    store.change(REFUND, 'id: refund\ntitle: Refunds\n')
    expect(await store.save('', { named: true })).toBe(true)
    store.change(REFUND, 'id: refund\n')
    expect(await store.save('The title was changed')).toBe(true)
    expect(saves.slice(2).map(({ body }) => 'named' in body)).toEqual([false, false])
  })

  test('one deletes the file that the other changed, in both directions', async () => {
    const { store, saves, now } = setUp({ files, packages: { 2: { [HEAD]: 'title: theirs\n', [ALL]: OLD[ALL] } }, save: ({ base }) => (base === 1 ? refusedBy(2) : saved(3)) })
    store.change(REFUND, mine)
    store.change(HEAD, null)
    await store.save('')
    expect([placesOf(store), placesOf(store, HEAD)]).toEqual([{ kind: 'file', theirs: null }, { kind: 'file', theirs: 'title: theirs\n' }])
    // Writing on in a file that they deleted decides nothing
    store.change(REFUND, `${mine}# more\n`, [])
    expect(now().toDecide.size).toBe(2)
    store.decide(REFUND, false)
    store.decide(HEAD, true)
    expect([now().toDecide.size, changesOf(store)]).toEqual([0, { [REFUND]: `${mine}# more\n` }])
    await store.save('')
    expect(saves[1]!.body).toMatchObject({ base: 2, files: [{ path: REFUND, content: `${mine}# more\n` }], deleted: [] })

    const other = setUp({ files, packages: { 2: { [HEAD]: 'title: theirs\n', [ALL]: OLD[ALL] } }, save: () => refusedBy(2) })
    other.store.change(REFUND, mine)
    other.store.change(HEAD, null)
    await other.store.save('')
    other.store.decide(REFUND, true)
    other.store.decide(HEAD, false)
    expect(changesOf(other.store)).toEqual({ [HEAD]: null })
  })

  test('a third version while something is still to decide: nothing of the question is lost', async () => {
    const second = { ...files, [REFUND]: theirs, [HEAD]: 'title: theirs\n' }
    const { store, now } = setUp({ files, packages: { 2: second }, save: () => refusedBy(2) })
    store.change(REFUND, mine)
    store.change(HEAD, 'title: mine\n')
    await store.save('')
    const before = now().toDecide.get(REFUND)
    // Version 3 changes one of the two files again, at another place
    store.follow({ version: 3, files: bytes({ ...second, [HEAD]: 'title: theirs\nabout: x\n' }) })
    expect(now().newer).toBe(3)
    await store.bringIn()
    expect([now().base.version, now().newer, now().brought]).toEqual([3, null, { from: 2, to: 3 }])
    expect(now().toDecide.get(REFUND)).toBe(before!)
    expect(placesOf(store, HEAD)).toEqual([['title: mine\n', 'title: theirs\nabout: x\n']])
    // The version does not become newer by asking again
    await store.bringIn()
    expect(now().base.version).toBe(3)
  })

  test('what goes together after all is saved at once, and what is there already is no version', async () => {
    const { store, saves, now } = setUp({ files, packages: { 2: { ...files, [REFUND]: FLOW.replace('1h', '2h') } }, save: ({ base }) => (base === 1 ? refusedBy(2) : saved(3)) })
    store.change(REFUND, mine)
    expect(await store.save('')).toBe(true)
    expect(saves.map(({ body }) => [body.base, body.files?.[0]?.content])).toEqual([[1, mine], [2, both]])
    const same = setUp({ files, packages: { 2: { ...files, [REFUND]: mine } }, save: () => refusedBy(2) })
    same.store.change(REFUND, mine)
    expect(await same.store.save('')).toBe(true)
    expect([same.saves.length, same.now().base.version, same.now().saved]).toEqual([1, 2, { version: 2, joined: false, nothingNew: true }])
    // A server that refuses the version that it calls the newest is not asked for ever
    const odd = setUp({ files, save: () => refusedBy(1) })
    odd.store.change(REFUND, mine)
    expect(await odd.store.save('')).toBe(false)
    expect([odd.saves.length, reasonOf(odd.now().refused), now().saving]).toEqual([1, 'same_place_changed', false])
  })

  test('the last letters are in it, although the editor had not told of them', async () => {
    let hand = () => {}
    const { store, now } = setUp({ files, packages: { 2: { ...files, [REFUND]: theirs } }, save: () => refusedBy(2), flush: () => hand() })
    store.change(REFUND, mine)
    const saving = store.save('')
    hand = () => { hand = () => {}; store.change(REFUND, mine.replace('Mine', 'Mine!'), []) }
    await saving
    expect(textOf(now().files, REFUND)).toBe(both.replace('Mine', 'Mine!'))
    expect(placesOf(store)).toEqual([['    title: Mine!\n', '    title: Theirs\n']])
  })

  test('the question is kept with the draft, and goes away when the change is taken back', async () => {
    const packages = { 2: { ...files, [REFUND]: theirs } }
    const first = setUp({ files, packages, save: () => refusedBy(2) })
    first.store.change(REFUND, mine)
    await first.store.save('')
    const asked = first.now().toDecide.get(REFUND)!
    first.store.close()
    await Bun.sleep(0)
    const { store, now, saves } = setUp({ files, packages, keeper: first.keeper })
    await store.open()
    await store.goOnWith(now().kept[0]!)
    expect([now().base.version, now().toDecide.get(REFUND)]).toEqual([2, asked])
    expect(await store.save('')).toBe(false)
    expect(saves).toHaveLength(0)
    store.change(REFUND, theirs, [])
    expect([now().toDecide.size, now().changes.size, now().brought]).toEqual([0, 0, null])
  })
})

describe('what stays in the browser', () => {
  test('a change is written a moment later, a save deletes the copy, and a page that goes away writes at once', async () => {
    const keeper = new Keeper()
    const { store } = setUp({ keeper })
    await store.open()
    store.change(HEAD, 'title: 1\n')
    expect(keeper.drafts.size).toBe(0)
    store.keepNow()
    expect([...keeper.drafts.values()]).toEqual([expect.objectContaining({ base: 1, changes: [[HEAD, 'title: 1\n']], at: 7 })])
    expect(keeper.held.size).toBe(1)
    await store.save('')
    expect(keeper.drafts.size).toBe(0)

    store.change(HEAD, 'title: 2\n')
    store.close()
    await Bun.sleep(0)
    expect([...keeper.drafts.values()]).toEqual([expect.objectContaining({ base: 2, changes: [[HEAD, 'title: 2\n']] })])
    expect([keeper.held.size, keeper.isClosed]).toEqual([0, true])
  })

  test('the timer writes too', async () => {
    const { store, keeper } = setUp()
    store.change(HEAD, 'title: 1\n')
    const until = Date.now() + 5_000
    while (keeper.drafts.size === 0 && Date.now() < until) await Bun.sleep(20)
    expect(keeper.drafts.size).toBe(1)
  })

  test('what was saved while the page went away is not offered again, whenever the page hears of it', async () => {
    const keeper = new Keeper()
    const changes: [string, string | null][] = [[HEAD, 'title: mine\n'], [REFUND, null]]
    await keeper.keep({ id: 'a', base: 1, changes, at: 1 })
    const { store, now } = setUp({ keeper })
    await store.open()
    expect(now().kept).toHaveLength(1)
    // somebody else saved, and only a part of it is the same
    store.follow({ version: 2, files: bytes({ ...OLD, [HEAD]: 'title: mine\n' }) })
    expect(now().kept).toHaveLength(1)
    store.follow({ version: 3, files: bytes({ [HEAD]: 'title: mine\n' }) })
    expect([now().kept, keeper.drafts.size]).toEqual([[], 0])
    await keeper.keep({ id: 'b', base: 1, changes, at: 1 })
    await store.open()
    expect([now().kept, keeper.drafts.size]).toEqual([[], 0])
  })

  test('a later visit goes on with it on its own version, and the same draft is written on', async () => {
    const first = setUp()
    first.store.change(HEAD, 'title: 1\n')
    first.store.change(REFUND, null)
    first.store.close()
    await Bun.sleep(0)
    const { keeper } = first
    const { store, now } = setUp({ keeper, packages: { 1: OLD } })
    // Meanwhile somebody saved versions 2 and 3
    store.follow({ version: 3, files: bytes({ ...OLD, [HEAD]: 'title: theirs\n' }) })
    await store.open()
    expect(now().kept).toHaveLength(1)
    await store.goOnWith(now().kept[0]!)
    expect([now().base.version, now().newer, now().kept, changesOf(store)]).toEqual([1, 3, [], { [HEAD]: 'title: 1\n', [REFUND]: null }])
    store.change(HEAD, 'title: 12\n')
    store.keepNow()
    expect([...keeper.drafts.values()]).toEqual([expect.objectContaining({ base: 1, changes: [[HEAD, 'title: 12\n'], [REFUND, null]] })])

    // Everything taken back: nothing holds the person on the old version, and nothing is offered again
    store.change(HEAD, 'title: Refunds\n')
    store.change(REFUND, 'id: refund\ntitle: Refund\n')
    expect([now().base.version, now().newer, keeper.drafts.size]).toEqual([3, null, 0])
  })

  test('the version of a draft was put together with others: it goes onto the newest one, and everything different is asked about', async () => {
    const keeper = new Keeper()
    const NEW = 'agents/reader.yaml'
    const changes: [string, string | null][] = [[HEAD, 'title: mine\n'], [REFUND, null], [NEW, 'id: reader\n']]
    await keeper.keep({ id: 'a', base: 1, changes, at: 1 })
    const gone = errorAnswer(404, 'not_found', { reason: 'put_together', into: 5 })
    const { store, saves, now } = setUp({ keeper, packages: { 1: gone }, save: () => saved(8) })
    store.follow({ version: 7, files: bytes({ ...OLD, [HEAD]: 'title: theirs\n' }) })
    await store.open()
    await store.goOnWith(now().kept[0]!)
    expect([now().base.version, now().newer, now().kept, now().brought]).toEqual([7, null, [], { from: 1, to: 7 }])
    // the new file is no question, because nobody else has one there
    expect(changesOf(store)).toEqual({ [HEAD]: 'title: mine\n', [REFUND]: null, [NEW]: 'id: reader\n' })
    expect([...now().toDecide].map(([path, about]) => [path, about.kind])).toEqual([[HEAD, 'places'], [REFUND, 'file']])
    expect(await store.save('')).toBe(false)
    expect(saves).toEqual([])
    store.keepNow()
    expect([...keeper.drafts.values()]).toEqual([expect.objectContaining({ id: 'a', base: 7, changes })])

    store.decide(REFUND, true)
    store.change(HEAD, 'title: both\n', [])
    expect(await store.save('')).toBe(true)
    expect(saves[0]!.body).toMatchObject({ base: 7, deleted: [] })
    expect(Object.fromEntries(saves[0]!.body.files!.map(({ path, content }) => [path, content]))).toEqual({ [HEAD]: 'title: both\n', [NEW]: 'id: reader\n' })
  })
  test('a draft whose version cannot be read for another reason stays where it is', async () => {
    const { store, keeper, now } = setUp({ packages: { 1: errorAnswer(404, 'not_found') } })
    store.follow({ version: 7, files: bytes(OLD) })
    await keeper.keep({ id: 'a', base: 1, changes: [[HEAD, 'title: mine\n']], at: 1 })
    await store.open()
    await expect(store.goOnWith(now().kept[0]!)).rejects.toMatchObject({ status: 404 })
    expect([now().kept.length, now().changes.size, keeper.drafts.size]).toEqual([1, 0, 1])
  })

  test('a draft is thrown away, and one never takes the place of what was typed since', async () => {
    const { store, keeper, now } = setUp()
    for (const id of ['a', 'b']) await keeper.keep({ id, base: 1, changes: [[HEAD, id]], at: 1 })
    await store.open()
    await store.throwAway(now().kept[0]!)
    expect([now().kept.length, keeper.drafts.size]).toEqual([1, 1])
    store.change(REFUND, 'id: x\n')
    await store.goOnWith(now().kept[0]!)
    expect(changesOf(store)).toEqual({ [REFUND]: 'id: x\n' })
  })

  test('a browser that keeps nothing is told to the person, and saving works', async () => {
    const { store, keeper, now } = setUp()
    keeper.refuses = true
    await store.open()
    expect(now().keeps).toBe(false)
    store.change(HEAD, 'title: 1\n')
    store.keepNow()
    await Bun.sleep(0)
    expect(now().keeps).toBe(false)
    expect(await store.save('')).toBe(true)
    keeper.refuses = false
    store.change(HEAD, 'title: 2\n')
    store.keepNow()
    await Bun.sleep(0)
    expect(now().keeps).toBe(true)
  })
})

describe('a file that is no text (LIB-2)', () => {
  const [TEXT, PAPER] = ['skills/letters/SKILL.md', 'skills/letters/assets/paper.png']
  const picture = (sign: number): Uint8Array => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, sign])
  const [first, second, third] = [1, 2, 3].map((sign) => wordsOf(picture(sign))) as [string, string, string]
  const files = { [TEXT]: '---\nname: letters\n---\n', [PAPER]: first }
  const open = (options: Parameters<typeof setUp>[0] = {}) => {
    const all = setUp({ ...options, files: { [TEXT]: files[TEXT]! } })
    all.store.follow({ version: 2, files: new Map([...bytes({ [TEXT]: files[TEXT]! }), [PAPER, picture(1)]]) })
    return all
  }

  test('it is listed below its skill, and says its bytes behind a mark', () => {
    const { now } = open()
    expect(isNoText(textOf(now().files, PAPER)!)).toBe(true)
    expect(groupsOf(now().base.files, now().changes)).toEqual([{ name: 'skills', files: [{ path: TEXT, name: 'letters', mark: null }, { path: PAPER, name: 'letters/assets/paper.png', mark: null }] }])
  })

  test('another picture is a change, the same one is none, and a save sends its bytes', async () => {
    const { store, saves, now } = open({ save: () => saved(3) })
    store.change(PAPER, second)
    expect(now().files.get(PAPER)).toEqual(picture(2))
    store.change(PAPER, first)
    expect(now().changes.size).toBe(0)
    store.change(PAPER, second)
    store.change('skills/letters/references/tone.md', 'Be kind.')
    expect(await store.save('Another paper')).toBe(true)
    expect(saves[0]!.body.files).toEqual([{ path: PAPER, content: second }, { path: 'skills/letters/references/tone.md', content: 'Be kind.' }])
    expect(now().base.files.get(PAPER)).toEqual(picture(2))
  })

  test('two people put another picture there: one of them is taken as a whole, and nothing is joined inside it', async () => {
    const theirs = { ...files, [PAPER]: third }
    for (const takeTheirs of [true, false]) {
      const refused = errorAnswer(409, 'conflict', { reason: 'same_place_changed', base: 2, currentVersion: 3, conflicts: [], total: 1 } satisfies StudioSaveConflict)
      const { store, now } = open({ packages: { 3: theirs }, save: ({ base }) => (base === 2 ? refused : saved(4)) })
      store.change(PAPER, second)
      await store.save('')
      expect(now().toDecide.get(PAPER)).toEqual({ kind: 'file', theirs: third })
      store.decide(PAPER, takeTheirs)
      expect([now().toDecide.size, textOf(now().files, PAPER)]).toEqual([0, takeTheirs ? third : second])
    }
  })
})
