/**
 * Whose words are in a release when they were written in the business map, outside the package (STU-8, #1481): whoever wrote them is no second
 * person. Run by `bun run test:platform studio/releases/__tests__/writers`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { StudioMapDrafted, type StudioMapDrafts, type StudioMapKey } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { keyOf, REFUND } from '../../ontology/__tests__/map-world.ts'
import { forgetWriter } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)

type Who = 'owner' | 'admin' | 'editor' | 'viewer' | 'second'
let r: ReleasesWorld
let A: Record<Who, Person>
beforeAll(async () => {
  r = await releasesWorld('writers')
  A = { ...r.m.c.members.A, second: await r.m.w.signIn(`second-${Date.now().toString(36)}@a.test`) }
  await addMember(r.m.w, r.m.c.orgA.id, A.second, 'admin')
  await r.haveKey()
}, 120_000)
beforeEach(() => {
  // the limits of an hour and of a minute are not what this is about
  r.m.w.clock.now += 30_000
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

type Draft = StudioMapDrafts['entries'][number]
const RULE = 'rule/refund-allowed'
let names = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: writers-${++names}`) } : file))

/** A table that nothing in the package names, so that it can come and go. `title` is what somebody made up. */
const table = (id: string, title = `The ${id}`): Draft => ({
  kind: 'object',
  content: {
    id, title, table: `public.${id}`, key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: 'orders', place: `public.${id}`, found_by: { method: 'key' } }, owner: 'role:shop-lead',
    valid: { from: '2020-01-01', until: null },
  } as Draft['content'],
})
/** What `table('parcel')` says, as a file. */
const PARCEL = 'id: parcel\ntitle: The parcel\ntable: public.parcel\nkey: [id]\nfields: { id: { type: integer } }\nsource: { kind: database, ref: orders, place: public.parcel, found_by: { method: key } }\nowner: role:shop-lead\nvalid: { from: 2020-01-01, until: null }\n'
async function put(id: string, who: Person, ...entries: Draft[]): Promise<StudioMapDrafted> {
  const answer = await r.m.w.call(who, 'POST', r.m.url(id, '/drafts'), { from: 'from-sql', entries })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return StudioMapDrafted.parse(answer.body)
}
const change = async (id: string, key: string, who: Person, to: Record<string, unknown>) => {
  const { revision, content } = await r.m.entry(id, key)
  return r.m.decide(id, key, { decision: 'change', revision, content: { ...content, ...to } }, who)
}
const takeOut = async (id: string, key: string, who: Person) => r.m.decide(id, key, { decision: 'reject', revision: (await r.m.entry(id, key)).revision, note: 'Not needed.', means: 'out' }, who)
const bringBack = async (id: string, key: string, who: Person) => r.m.decide(id, key, { decision: 'bring_back', revision: (await r.m.entry(id, key)).revision }, who)
const together = async (id: string, keys: string[], who: Person): Promise<number> => {
  const entries: Array<StudioMapKey & { seen: string; revision: number }> = []
  for (const key of keys) { const { digest, revision } = await r.m.entry(id, key); entries.push({ ...keyOf(key), seen: digest!, revision }) }
  const answer = await r.m.w.call(who, 'POST', r.m.url(id, '/approvals'), { entries, note: '' })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return answer.body.version
}

let count = 0
/** A project whose newest version is released: from here on nobody has changed anything. */
async function released(): Promise<string> {
  const id = await r.ready(named())
  await release(id, A.admin)
  // the next one needs a number of its own, and that is a change of the editor
  await r.number(id, `1.${++count}.0`)
  return id
}
async function release(id: string, who: Person): Promise<void> {
  const { id: asked } = await r.ask(id)
  await r.approve(id, asked, who)
  await r.sign(id, asked, A.owner)
}

const nameOf = (userId: string | undefined): string => Object.entries(A).find(([, one]) => one.userId === userId)?.[0] ?? String(userId)
/** Who wrote it, as the page says it. */
const writers = async (id: string): Promise<string[]> => (await r.page(id)).editors.people.map(({ person }) => nameOf(person.id)).sort()

/** Asks for the release and has each of these people approve it: all of them are refused because they wrote something of it. */
async function refusedFor(id: string, ...people: Who[]): Promise<string> {
  await r.addReport(id)
  const { id: asked } = await r.ask(id)
  for (const who of people) {
    const { mayNotReview, report } = await r.get(id, asked, A[who])
    expect([who, mayNotReview]).toEqual([who, 'edited_by_you'])
    expect((await r.page(id, A[who])).may.allow).toBe(false)
    expect(await r.refused(r.call(A[who], 'POST', id, `/releases/${asked}/approve`, { words: 'Read and right.', report: report!.id, wroteNone: true }))).toEqual({
      status: 403, code: 'forbidden', message: 'You wrote, changed or put in something that is new since the last release, so somebody else has to approve this one.', details: { reason: 'edited_by_you' },
    })
  }
  return asked
}

describe('nobody releases their own words alone', () => {
  test('who puts entries in as a program and approves them there', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel', 'My own words'))
    expect(await writers(id)).toEqual(['editor'])
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor'])
    const asked = await refusedFor(id, 'admin')
    expect((await r.approve(id, asked, A.owner)).state).toBe('approved')
  })

  test('who brings an entry back with other words, and has a colleague approve it', async () => {
    const id = await released()
    await takeOut(id, RULE, A.admin)
    await bringBack(id, RULE, A.owner)
    const { table: rows, ...rule } = (await r.m.entry(id, RULE)).content as Record<string, any>
    const higher = JSON.parse(JSON.stringify(rows).replaceAll('5000.00', '900000.00'))
    expect(JSON.stringify(higher)).toContain('900000.00')
    await change(id, RULE, A.owner, { ...rule, table: higher })
    await r.m.approve(id, RULE, A.admin)
    const asked = await refusedFor(id, 'owner', 'admin')
    expect((await r.approve(id, asked, A.second)).state).toBe('approved')
  })
})

describe('who counts when an entry comes in from outside the package', () => {
  test('who put in what a program found, and not who approved it', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'), table('pallet'))
    await r.m.approve(id, 'object/parcel', A.owner)
    expect(await writers(id)).toEqual(['admin', 'editor'])
    const asked = await refusedFor(id, 'admin')
    expect((await r.approve(id, asked, A.owner)).state).toBe('approved')
  })

  test('two people who wrote it one after the other, also when the second one approves it', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'), table('pallet'))
    for (const key of ['object/parcel', 'object/pallet']) {
      await change(id, key, A.owner, { title: 'What the owner calls it' })
      await change(id, key, A.admin, { title: 'What the admin calls it' })
    }
    await r.m.approve(id, 'object/parcel', A.second)
    expect((await r.page(id)).editors.people.map(({ person, versions }) => [nameOf(person.id), versions]).sort()).toEqual([['admin', 1], ['editor', 2], ['owner', 1]])
    const asked = await refusedFor(id, 'owner', 'admin')
    expect((await r.approve(id, asked, A.second)).state).toBe('approved')
    await r.m.approve(id, 'object/pallet', A.admin)
    expect((await r.page(id)).editors.people.map(({ person, versions }) => [nameOf(person.id), versions]).sort()).toEqual([['admin', 2], ['editor', 3], ['owner', 2]])
  })

  test('who gave it to another owner, and who took what a program found beside it', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'))
    await r.m.decide(id, 'object/parcel', { decision: 'give', revision: (await r.m.entry(id, 'object/parcel')).revision, owner: 'role:finance-head' }, A.owner)
    await put(id, A.admin, table('parcel', 'Found again, with words of the admin'))
    const { proposals, revision } = await r.m.entry(id, 'object/parcel')
    await r.m.decide(id, 'object/parcel', { decision: 'take', revision, proposal: proposals[0]!.digest }, A.second)
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner', 'second'])
  })

  test('all who wrote one of several entries that somebody approved together', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await put(id, A.owner, table('pallet'))
    await together(id, ['object/parcel', 'object/pallet'], A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
    await refusedFor(id, 'admin', 'owner')
  })

  test('everybody who put something of it in, and not who found the same again', async () => {
    const id = await released()
    await put(id, A.owner, table('parcel', 'Old words'))
    expect(await put(id, A.admin, table('parcel', 'New words'))).toMatchObject({ updated: 1 })
    expect(await put(id, A.second, table('parcel', 'New words'))).toMatchObject({ unchanged: 1 })
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
  })

  test('who says once who is responsible for all drafts, and still whoever had put them in', async () => {
    const id = await released()
    const { owner: _owner, ...content } = table('parcel').content as Record<string, unknown>
    const entries = [{ kind: 'object', content }] as Draft[]
    await put(id, A.admin, ...entries)
    const answer = await r.m.w.call(A.owner, 'POST', r.m.url(id, '/drafts'), { from: 'from-sql', entries, owner: 'role:shop-lead' })
    expect([answer.status, answer.body.updated]).toEqual([200, 1])
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
    await refusedFor(id, 'admin', 'owner')
  })

  test('nobody while it waits, and nobody any more when it was turned down', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await change(id, 'object/parcel', A.owner, { title: 'Mine' })
    expect(await writers(id)).toEqual(['editor'])
    await takeOut(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['editor'])
    // but they do when somebody brings it back
    await bringBack(id, 'object/parcel', A.second)
    await r.m.approve(id, 'object/parcel', A.owner)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner', 'second'])
  })
})

describe('an entry in the package', () => {
  test('its approval is no change, whoever wrote it', async () => {
    const id = await released()
    const text = (await r.m.file(id, 'ontology/rules/refund-allowed.yaml'))!
    await r.m.save(id, [{ path: 'ontology/rules/refund-allowed.yaml', content: text.replace('Only a paid invoice', 'Only an invoice that is paid') }], [], A.owner)
    await r.m.approve(id, RULE, A.admin)
    expect(await writers(id)).toEqual(['editor', 'owner'])
    const asked = await refusedFor(id, 'owner')
    expect((await r.approve(id, asked, A.admin)).state).toBe('approved')
  })

  test('who takes what a program found brings in the words of whoever put them in', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'))
    await r.m.approve(id, 'object/parcel', A.second)
    await release(await withReport(id), A.second)
    await r.number(id, `1.${++count}.0`)
    await put(id, A.admin, table('parcel', 'Words of the admin'))
    // another find beside it does not make the first one theirs
    await put(id, A.second, table('parcel', 'Words of the second'))
    const { proposals, revision } = await r.m.entry(id, 'object/parcel')
    await r.m.decide(id, 'object/parcel', { decision: 'take', revision, proposal: proposals[0]!.digest }, A.owner)
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
  })

  test('words of the map that somebody saved as a file too, and that a program changed afterwards', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL }], [], A.editor)
    expect(await r.m.entry(id, 'object/parcel')).toMatchObject({ inPackage: true, proposals: [] })
    // nobody has touched it, so the program writes it anew, and only the approval brings that into the package. Who had put it in stays
    expect(await put(id, A.owner, table('parcel', 'Words of the owner'))).toMatchObject({ updated: 1 })
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await r.m.file(id, 'ontology/objects/parcel.yaml')).toContain('Words of the owner')
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
  })

  test('words that a program wrote anew there, and that a person changes before anybody approves them: once, with that change', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'))
    await r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL }], [], A.editor)
    expect(await put(id, A.owner, table('parcel', 'Words of the owner'))).toMatchObject({ updated: 1 })
    const { version } = await change(id, 'object/parcel', A.admin, { title: 'Words of the owner, and of the admin' })
    expect(version).not.toBeNull()
    await r.m.approve(id, 'object/parcel', A.second)
    const { people } = (await r.page(id)).editors
    expect(people.map(({ person, versions }) => [nameOf(person.id), versions]).sort()).toEqual([['admin', 1], ['editor', 3], ['owner', 1]])
  })

  test('words that waited in the map, and that somebody saved as a file as they are: who had written them counts too', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL }], [], A.editor)
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor'])
    await refusedFor(id, 'admin')
  })

  test('words that somebody saved as a file instead of those that waited: only theirs', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL.replace('The parcel', 'Other words') }], [], A.editor)
    await r.m.approve(id, 'object/parcel', A.second)
    expect(await writers(id)).toEqual(['editor'])
  })
})

const withReport = async (id: string): Promise<string> => (await r.addReport(id), id)

describe('what comes back', () => {
  test('from a version that no release had: who wrote it there counts, although somebody else brings it back', async () => {
    const id = await released()
    // the admin writes an entry in the package, and somebody takes it out before the release
    await r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL.replace('The parcel', 'Words of the admin') }], [], A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor'])
    await takeOut(id, 'object/parcel', A.owner)
    await release(await withReport(id), A.second)
    await r.number(id, `1.${++count}.0`)
    expect(await writers(id)).toEqual(['editor'])
    await bringBack(id, 'object/parcel', A.owner)
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
    const asked = await refusedFor(id, 'admin', 'owner')
    expect((await r.approve(id, asked, A.second)).state).toBe('approved')
  })

  test('everybody who had written it until it was taken out, and not who writes the file anew', async () => {
    const id = await released()
    const save = (who: Person, words: string) => r.m.save(id, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL.replace('The parcel', words) }], [], who)
    await save(A.admin, 'Words of the admin')
    await save(A.owner, 'Words of the owner')
    await takeOut(id, 'object/parcel', A.owner)
    await release(await withReport(id), A.second)
    await r.number(id, `1.${++count}.0`)
    await bringBack(id, 'object/parcel', A.second)
    await r.m.approve(id, 'object/parcel', A.owner)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner', 'second'])
    // the same entry in another project, where somebody types it again
    const other = await released()
    await r.m.save(other, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL }], [], A.admin)
    await takeOut(other, 'object/parcel', A.owner)
    await release(await withReport(other), A.second)
    await r.m.save(other, [{ path: 'ontology/objects/parcel.yaml', content: PARCEL.replace('The parcel', 'Other words') }], [], A.editor)
    await r.m.approve(other, 'object/parcel', A.admin)
    expect(await writers(other)).toEqual(['editor'])
  })

  test('from a version that a release had: only who brings it back', async () => {
    const id = await released()
    await put(id, A.admin, table('parcel'))
    await r.m.approve(id, 'object/parcel', A.second)
    await release(await withReport(id), A.second)
    await r.number(id, `1.${++count}.0`)
    await takeOut(id, 'object/parcel', A.second)
    await bringBack(id, 'object/parcel', A.owner)
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['editor', 'owner', 'second'])
  })

  test('with a version that somebody restores: who wrote in the map for it', async () => {
    const id = await released()
    const before = (await r.files(id)).version
    await put(id, A.admin, table('parcel'))
    const { version } = await r.m.approve(id, 'object/parcel', A.owner)
    const restore = async (from: number) => {
      const answer = await r.m.w.call(A.editor, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/versions/${from}/restore`, { base: (await r.files(id)).version, message: 'Back' })
      expect(answer.status).toBe(200)
    }
    await restore(before)
    await release(await withReport(id), A.second)
    await restore(version!)
    // the approval of an entry holds for its words, so nobody has to approve it again
    expect(await writers(id)).toEqual(['admin', 'editor'])
  })
})

describe('what nobody knows', () => {
  const forget = (id: string) => r.m.w.t.admin`update studio_map_entries set about = (about::jsonb - 'writers' - 'putBy')::json where project_id = ${id}`

  test('an entry from before Studio kept this: who approved it counts, with those who decided about its words', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'), table('pallet'))
    await change(id, 'object/parcel', A.owner, { title: 'Mine' })
    await forget(id)
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
    await refusedFor(id, 'admin', 'owner')
  })

  test('also when a program writes it anew', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'))
    await forget(id)
    expect(await put(id, A.owner, table('parcel', 'New words'))).toMatchObject({ updated: 1 })
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
  })

  test('also when somebody changes it afterwards, or when it was out', async () => {
    const id = await released()
    await put(id, A.editor, table('parcel'), table('pallet'))
    await takeOut(id, 'object/pallet', A.second)
    await forget(id)
    await change(id, 'object/parcel', A.owner, { title: 'Mine' })
    await r.m.approve(id, 'object/parcel', A.admin)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
    await bringBack(id, 'object/pallet', A.owner)
    await r.m.approve(id, 'object/pallet', A.second)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner', 'second'])
  })

  test('both of the two people who approve an action that cannot be taken back', async () => {
    const id = await released()
    const { content } = await r.m.entry(id, 'action/book-refund')
    const { state: _state, approved: _approved, ...action } = content as Record<string, unknown>
    await put(id, A.editor, { kind: 'action', content: { ...action, id: 'book-again', title: 'Book it again', source: { kind: 'document', ref: 'refund-policy.pdf', quote: 'Once more.' } } as unknown as Draft['content'] })
    await forget(id)
    await r.m.approve(id, 'action/book-again', A.admin)
    expect(await writers(id)).toEqual(['editor'])
    await r.m.approve(id, 'action/book-again', A.owner)
    expect(await writers(id)).toEqual(['admin', 'editor', 'owner'])
  })

  test('approvals of before: the migration writes who had decided about the words, and who approved them', async () => {
    const id = await released()
    const update = readFileSync(join(import.meta.dir, '../../../../../../packages/db/migrations/0367_studio_version_writers.sql'), 'utf8').split(/^(?=update studio_versions)/m)[1]!
    // before it came in, the same entry was in the package and out of it again
    await put(id, A.editor, table('parcel'), table('pallet'))
    await r.m.approve(id, 'object/parcel', A.second)
    await takeOut(id, 'object/parcel', A.second)
    await bringBack(id, 'object/parcel', A.owner)
    const first = (await r.m.approve(id, 'object/parcel', A.admin)).version!
    await change(id, 'object/parcel', A.owner, { title: 'In the package' })
    // this one was in the package already, so its approval brings nothing in
    const second = (await r.m.approve(id, 'object/parcel', A.admin)).version!
    const third = await together(id, ['object/pallet'], A.owner)
    // decided after the approval, and about another entry
    await takeOut(id, 'object/pallet', A.second)
    await bringBack(id, 'object/pallet', A.second)
    await r.m.w.t.admin`update studio_versions set written_by = '{}' where project_id = ${id}`
    await r.m.w.t.admin.unsafe(update)
    const rows = (await r.m.w.t.admin`select version, to_jsonb(written_by) as ids from studio_versions where project_id = ${id} and version in (${first}, ${second}, ${third}) order by version`) as Array<{ version: number; ids: string[] }>
    expect(rows.map(({ version, ids }) => [version, ids.map(nameOf).sort()])).toEqual([[first, ['admin', 'owner']], [second, []], [third, ['owner']]])
  })

  test('a writer whose account is gone: the second person says that they did not write it', async () => {
    const id = await released()
    const gone = await r.m.w.signIn(`gone-${id}@a.test`)
    await addMember(r.m.w, r.m.c.orgA.id, gone, 'admin')
    await put(id, gone, table('parcel'))
    const { version } = await r.m.approve(id, 'object/parcel', A.owner)
    expect(await writers(id)).toEqual([gone.userId, 'editor'])
    await r.m.w.t.admin`delete from memberships where user_id = ${gone.userId}`
    // who only left the organisation still counts, for the day on which they come back
    expect(await writers(id)).toEqual([gone.userId, 'editor'])
    expect([await forgetWriter(r.m.w.t.db, gone.userId), await forgetWriter(r.m.w.t.db, gone.userId)]).toEqual([1, 0])
    expect((await r.page(id)).editors).toMatchObject({ people: [{ person: { id: A.editor.userId } }], unknown: [version!] })
    await r.addReport(id)
    const { id: asked } = await r.ask(id)
    const body = { words: 'Read and right.', report: (await r.get(id, asked)).report!.id }
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${asked}/approve`, body))).toMatchObject({ reason: 'someone_has_to_say' })
    expect((await r.approve(id, asked, A.owner, { wroteNone: true })).state).toBe('approved')
  })
})
