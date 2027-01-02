/**
 * Knowledge bases in the whole program (KBS-2, #1995): somebody sends documents, the workflows of two packages find them without a release, and
 * the record of a run opens the version that it read. Behind the switch `knowledge`: with it off, nothing of all this is there.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type HandbookOptions, handbookFiles, madeUpModels, madeUpVectorModel, pdfFile } from '@nexgile/agent-runtime/testing'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { startReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`

let t: TestInstallation
let program: Program | null = null
/** Olga owns the bases and is an operator, Eddie brings documents, Sven only searches, Ada is the administrator, and Nora works in another area. */
let people: Record<'olga' | 'eddie' | 'sven' | 'ada' | 'nora', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

/** One program at a time: the library of the engine allows one in a process. */
async function startWith(features: Array<'knowledge' | 'files'> = ['knowledge'], change?: (text: string) => string): Promise<Program> {
  await program?.stop()
  const settings = t.settings(change)
  program = await t.start({ search: { models: madeUpModels(madeUpVectorModel()) } }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features })) })
  people ??= {
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
    ada: await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator', 'finance-head'] }),
  }
  return program
}
const as = (who: keyof typeof people, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call(program!, people[who], method, path, body, headers)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body.error]).toEqual([status, undefined])
  return body
}
let count = 0
async function newBase(more: object = {}): Promise<string> {
  const id = `rules-${++count}`
  await good(as('ada', 'POST', BASES, { id, title: 'Refund rules', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], ...more }), 201)
  return id
}
const bytes = (text: string) => new Blob([text], { type: 'application/octet-stream' })
/** As `curl -T limits.md` does it. */
const send = (base: string, name: string, text: string, who: keyof typeof people = 'eddie', query = '') => as(who, 'PUT', `${BASES}/${base}/documents?name=${name}&file=${name}.md${query}`, bytes(text))

const install = async (options: HandbookOptions) => good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles(options) })), 201)
const activate = (id: string) => as('olga', 'POST', `${AREA}/releases/${id}/activate`, { reason: 'It is tested' })
async function activated(options: HandbookOptions): Promise<any> {
  const { release } = await install(options)
  return good(activate(release.id))
}
interface Told { run: string; texts: string[]; documents: any[]; notes: string[]; state: string }
const begin = async (question: string, workflow = 'ask', more: object = {}): Promise<string> => (await good(as('olga', 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `q-${++count}`, question, ...more } }), 201)).runId
const eventsOf = async (runId: string): Promise<any[]> => (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map(({ event }: any) => event)
const ask = async (question: string, workflow?: string, more?: object): Promise<Told> => toldBy(await begin(question, workflow, more))
async function toldBy(runId: string): Promise<Told> {
  let run: any
  await until('the case is over', async () => (run = (await as('olga', 'GET', `${AREA}/runs/${runId}`)).body).endedAt !== null && run.isSettled)
  const read = (await eventsOf(runId)).find(({ type }: any) => type === 'action.done')
  return { run: runId, state: run.state, texts: (read?.output ?? []).map(({ text }: any) => text), documents: read?.documents ?? [], notes: read?.notes ?? [] }
}

describe('with the switch on', () => {
  beforeAll(() => startWith().then(() => {}))

  test('a document that somebody sends answers in two packages at once, and so does its corrected text. The record of the old run opens the old one', async () => {
    const base = await newBase()
    await activated({ base })
    await activated({ base, name: 'service' })
    const begun = performance.now()
    expect(await good(send(base, 'limits', '# Limits\n\nThe refund is 80 euros for a night.'))).toMatchObject({ number: 1, version: 1, put: 1, waiting: 0, unreadable: 0, by: { kind: 'person', name: 'Eddie' } })
    const first = await ask('How much is the refund?')
    expect(first.texts).toEqual(['The refund is 80 euros for a night.'])
    // the target is 60 seconds from the upload to the right answer
    expect(performance.now() - begun).toBeLessThan(20_000)
    expect((await ask('How much is the refund?', 'ask-service')).texts).toEqual(['The refund is 80 euros for a night.'])

    expect(await good(send(base, 'limits', '# Limits\n\nThe refund is 95 euros for a night.'))).toMatchObject({ version: 2 })
    expect((await ask('How much is the refund?')).texts).toEqual(['The refund is 95 euros for a night.'])
    expect((await ask('How much is the refund?', 'ask-service')).texts).toEqual(['The refund is 95 euros for a night.'])
    expect(first.documents).toMatchObject([{ page: `knowledge/${base}/limits`, title: 'limits', version: '1' }])
    const { address } = first.documents[0]
    const { origin, path } = program!.runtime.settings.address
    expect(address).toBe(`${origin}${path}/areas/finance/knowledge-bases/${base}/document?name=limits&version=1`)
    const opened = await good(as('sven', 'GET', `${BASES}/${base}/document${new URL(address).search}`))
    expect(opened).toMatchObject({ name: 'limits', title: 'limits', version: 1, inVersion: 1, hasFile: true, texts: [{ text: 'The refund is 80 euros for a night.' }] })
    expect(opened).not.toHaveProperty('readers')
    const file = await as('sven', 'GET', `${BASES}/${base}/document/file${new URL(address).search}`)
    expect([file.status, file.body, file.headers.get('content-disposition')]).toEqual([200, '# Limits\n\nThe refund is 80 euros for a night.', expect.stringContaining('limits.md')])
  })

  test('the meaning is searched too, in both languages, once the documents are read for it', async () => {
    const base = await newBase()
    await good(send(base, 'money', '# Geld\n\nDie Erstattung kommt nach 14 Tagen.'))
    const found = () => good(as('sven', 'POST', `${BASES}/${base}/search`, { question: 'When do I get a refund?', by: 'meaning' }))
    await until('it is found by its meaning', async () => (await found()).parts.length > 0)
    expect(await found()).toMatchObject({ version: 1, withoutMeaning: null, parts: [{ text: 'Die Erstattung kommt nach 14 Tagen.', by: 'meaning', document: { name: 'money', version: 1 } }] })
  })

  test('how it is searched is a setting of the base: the next run goes by it without a release, and two people do not overwrite each other (KBS-4)', async () => {
    const base = await newBase()
    await activated({ base, by: null, limit: null })
    for (const key of ['one', 'two', 'three', 'four', 'five', 'six']) await good(send(base, key, `The refund of kind ${key} is paid at once.`))
    const settings = `${BASES}/${base}/settings`
    const first = await good(as('sven', 'GET', settings))
    expect(first).toMatchObject({ settings: { by: 'both', limit: 5, least: 0, alike: 'keep', sort: false, draft: false, length: 1_600, shared: 0, where: [] }, isEarlier: false, answering: null, rebuild: null, drafts: { usd: '0', drafts: 0 }, models: { meaning: true, sorts: false } })
    expect((await ask('How much is the refund?')).texts).toHaveLength(5)

    expect((await as('sven', 'PATCH', settings, { limit: 2 })).status).toBe(403)
    const changed = await good(as('eddie', 'PATCH', settings, { limit: 2, seen: first.seen }))
    expect(changed.settings).toEqual({ ...first.settings, limit: 2 })
    const next = await ask('How much is the refund?')
    expect(next.texts).toHaveLength(2)
    expect(next.notes).toContain(`Read in version 7 of the knowledge base "${base}".`)
    expect((await good(as('sven', 'GET', `${BASES}/${base}/versions`))).versions[0]).toMatchObject({ number: 7, what: 'settings', settings: { limit: 2 }, by: { name: 'Eddie' } })
    // Olga still has the page open that she opened before Eddie
    const late = await as('olga', 'PATCH', settings, { limit: 9, seen: first.seen })
    expect([late.status, late.body.error.code]).toEqual([409, 'conflict'])
    expect(late.body.error.message).toContain('Somebody else has changed how this knowledge base is searched')
    expect((await good(as('olga', 'GET', settings))).settings.limit).toBe(2)
    // back to the version before brings its settings back
    await good(as('olga', 'POST', `${BASES}/${base}/back`, { version: 6 }))
    expect((await good(as('olga', 'GET', settings))).settings.limit).toBe(5)
  })

  test('settings that would find nothing, or too much, are refused with a sentence, and nothing of them is kept (KBS-4)', async () => {
    const base = await newBase()
    const settings = `${BASES}/${base}/settings`
    const before = await good(as('eddie', 'GET', settings))
    for (const [body, says] of [
      [{ least: 1 }, 'A lowest score of 1 lets nothing through'], [{ limit: 0 }, 'at least 1 part'], [{ limit: 1_000 }, 'at most 50 parts'], [{ length: 400, shared: 500 }, 'Two parts cannot share 500 letters, because a part has only 400'], [{ shared: 900 }, 'Two parts would share 900 of their 1600 letters'],
      [{ where: [{ field: 'country', is: 'equals' }] }, 'names nothing that the field is compared with'], [{}, 'says nothing that shall change'], [{ seen: 'x' }, 'says nothing that shall change'], [{ limit: 3, what: 1 }, 'what'],
    ] as const) {
      const { status, body: { error } } = await as('eddie', 'PATCH', settings, body)
      expect({ body, status, says: JSON.stringify(error).includes(says) }).toEqual({ body, status: 400, says: true })
    }
    expect(await good(as('eddie', 'GET', settings))).toEqual(before)
  })

  test('another length of the parts reads all documents once more, and until that is done the old ones answer (KBS-4)', async () => {
    const base = await newBase()
    const settings = `${BASES}/${base}/settings`
    const long = Array.from({ length: 12 }, (_, at) => `Rule ${at + 1} says that the refund for room ${at + 1} is ${at + 10} euros, and that nobody has to ask for it twice.`).join('\n\n')
    await good(send(base, 'long', `# Rules\n\n${long}`))
    const search = async () => (await good(as('sven', 'POST', `${BASES}/${base}/search`, { question: 'refund room 7', by: 'words' }))) as { version: number; parts: Array<{ text: string }> }
    const old = (await search()).parts[0]!.text.length
    const { rebuild } = await good(as('eddie', 'PATCH', settings, { length: 200, shared: 50 }))
    expect(rebuild).toMatchObject({ settings: { length: 200, shared: 50 }, by: { name: 'Eddie' }, documents: 1 })
    await until('the new index is there', async () => {
      const [found, now] = [await search(), await good(as('eddie', 'GET', settings))]
      // whichever of them answers in this moment, it finds it
      expect(found.parts.length).toBeGreaterThan(0)
      return now.rebuild === null
    })
    const found = await search()
    expect(found.version).toBe(2)
    expect(Math.max(...found.parts.map(({ text }) => text.length))).toBeLessThanOrEqual(200)
    expect(old).toBeGreaterThan(200)
    // nothing to stop is no mistake
    expect(await good(as('eddie', 'DELETE', `${settings}/rebuild`))).toMatchObject({ rebuild: null, settings: { length: 200 } })
  })

  test('documents that an older version of the Runtime has read are counted for those who change the base, and one request has them read again (part of #1979)', async () => {
    const base = await newBase()
    const [one, settings] = [`${BASES}/${base}`, `${BASES}/${base}/settings`]
    await good(send(base, 'limits', 'The refund is 80 euros for a night in one of our houses.'))
    await good(send(base, 'office', 'The office opens at eight.'))
    expect([(await good(as('eddie', 'GET', one))).readBefore, (await good(as('eddie', 'GET', settings))).readBefore]).toEqual([0, 0])
    expect(await good(as('eddie', 'POST', `${settings}/rebuild`))).toMatchObject({ rebuild: null, readBefore: 0 })
    // as an older version has left them: of one it had made other parts, of the other the same ones
    await t.owner`update search_documents d set reading = 1, digest = case when d.name = 'limits' then 'older' else d.digest end from knowledge_bases b where b.id = ${base} and d.area_id = b.area_id and d.shelf_id = b.shelf_id`
    expect([(await good(as('eddie', 'GET', one))).readBefore, (await good(as('ada', 'GET', settings))).readBefore]).toEqual([2, 2])
    expect((await good(as('eddie', 'GET', BASES))).bases.find(({ id }: any) => id === base).readBefore).toBe(2)
    expect([(await good(as('sven', 'GET', one))).readBefore, (await good(as('sven', 'GET', settings))).readBefore]).toEqual([null, null])
    expect(await as('sven', 'POST', `${settings}/rebuild`)).toMatchObject({ status: 403 })
    expect((await good(as('eddie', 'POST', `${settings}/rebuild`))).rebuild).toMatchObject({ what: 'read_again', by: { name: 'Eddie' }, documents: 2 })
    await until('all are read', async () => (await good(as('eddie', 'GET', settings))).rebuild === null)
    expect(await good(as('eddie', 'GET', one))).toMatchObject({ readBefore: 0, inUse: 3, latest: 3 })
    expect((await good(as('eddie', 'GET', `${one}/versions`))).versions[0]).toMatchObject({ number: 3, what: 'read_again', changed: 1, added: 0, removed: 0, documents: 2, named: [{ name: 'limits', what: 'changed' }], by: { name: 'Eddie' } })
  })

  test('whoever may change it tries other settings on one search, and nothing of them is kept (KBS-4)', async () => {
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros for a night in one of our houses, and whoever wants it writes a letter.'))
    const search = `${BASES}/${base}/search`
    const tries = { by: 'words', least: 0.9 }
    const found = await good(as('eddie', 'POST', search, { question: 'refund for a pool in the winter', tries }))
    expect(found).toMatchObject({ version: 1, parts: [], underCount: 1, under: [{ document: { name: 'limits' }, by: 'words' }], alike: [], sortedBy: null, notSorted: null, draft: null, notDrafted: null })
    expect(found.under[0].score).toBeGreaterThan(0)
    expect(found.under[0].score).toBeLessThan(0.9)
    await good(send(base, 'late', 'A refund after a year is not paid.'))
    expect(await good(as('eddie', 'POST', search, { question: 'refund', tries: { sort: true, draft: true, by: 'both' } }))).toMatchObject({ sortedBy: null, notSorted: 'no_model', draft: null, notDrafted: 'no_model' })
    expect((await as('sven', 'POST', search, { question: 'refund', tries })).status).toBe(403)
    const { status, body } = await as('eddie', 'POST', search, { question: 'refund', tries: { length: 300 } })
    expect([status, body.error.message]).toEqual([400, expect.stringContaining('The length of the parts cannot be tried')])
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/settings`))).toMatchObject({ settings: { least: 0, sort: false } })
  })

  test('a workflow finds only what holds in the country of its case, and nothing when the case names none (KBS-4)', async () => {
    const base = await newBase()
    const fields = (value: object) => `&fields=${encodeURIComponent(JSON.stringify(value))}`
    await good(send(base, 'de', 'The refund is 80 euros.', 'eddie', fields({ Country: ['DE'] })))
    await good(send(base, 'at', '---\ncountry: AT\n---\n\nThe refund is 90 euros.'))
    await activated({ base, where: [{ field: 'country', is: 'equals', case: 'country' }] })
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/document?name=de`))).toMatchObject({ fields: { Country: ['DE'] } })
    const [de, at] = [await ask('How much is the refund?', 'ask', { country: 'de' }), await ask('How much is the refund?', 'ask', { country: 'AT' })]
    expect([de.texts, at.texts]).toEqual([['The refund is 80 euros.'], ['The refund is 90 euros.']])
    expect(de.notes.join(' ')).toContain('whose field "country" fits')
    const none = await ask('How much is the refund?', 'ask', { country: '' })
    expect(none.texts).toEqual([])
    expect(JSON.stringify(await eventsOf(none.run))).toContain('The field \\"country\\" of this case is empty')
  })

  test('the installation says which bases are missing, and the activation is refused until they are there', async () => {
    const base = `later-${++count}`
    const { release, missingBases } = await install({ base })
    expect(missingBases).toEqual([{ base, connections: ['papers'], why: 'not_there' }])
    const refused = await activate(release.id)
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'missing_bases', message: expect.stringContaining(`"${base}"`) } } })
    await good(as('ada', 'POST', BASES, { id: base, title: 'Later', owner: 'finance-head', agents: ['invoices'] }), 201)
    expect((await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).missingBases).toEqual([{ base, connections: ['papers'], why: 'not_open' }])
    expect((await activate(release.id)).body.error.reason).toBe('missing_bases')
    await good(as('ada', 'PATCH', `${BASES}/${base}`, { agents: ['invoices', 'handbook'] }))
    expect(await good(activate(release.id))).not.toHaveProperty('missingBases')
  })

  test('a package that decides by a base hears when its owner has approved nothing, and it can be activated all the same', async () => {
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    const { release, missingBases } = await install({ base, use: 'decide' })
    expect(missingBases).toEqual([{ base, connections: ['papers'], why: 'not_approved' }])
    expect((await good(activate(release.id))).missingBases).toEqual([{ base, connections: ['papers'], why: 'not_approved' }])
    expect((await ask('refund')).texts).toEqual([])
    await good(as('olga', 'PATCH', `${BASES}/${base}`, { needsApproval: true }))
    const text = await send(base, 'limits', 'The refund is 90 euros.')
    expect(text.body).toMatchObject({ version: 2 })
    expect(await good(as('olga', 'GET', `${BASES}/${base}`))).toMatchObject({ state: 'waits', inUse: 1, latest: 2 })
    expect((await as('eddie', 'POST', `${BASES}/${base}/approve`, { version: 2 })).status).toBe(403)
    expect((await as('olga', 'POST', `${BASES}/${base}/approve`, { version: 2 })).status).toBe(204)
    const { versions } = await good(as('olga', 'GET', `${BASES}/${base}/versions`))
    expect(versions[0]).toMatchObject({ number: 2, state: 'answers', by: { name: 'Eddie' }, decision: { by: { name: 'Olga' }, until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } })
    expect(await ask('refund')).toMatchObject({ texts: ['The refund is 90 euros.'], documents: [{ approval: { owner: 'finance-head' } }] })
    expect(await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).not.toHaveProperty('missingBases')
  })

  test('another area has nothing of it, not even a hint', async () => {
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    const other = BASES.replace('finance', 'sales')
    for (const path of [`${other}/${base}`, `${other}/${base}/documents`, `${other}/${base}/document?name=limits`]) {
      expect(await as('nora', 'GET', path)).toMatchObject({ status: 404, body: { error: { message: 'There is no such knowledge base, or it is not for you.' } } })
    }
    expect((await as('nora', 'GET', `${BASES}/${base}`)).status).toBe(404)
    expect((await good(as('nora', 'GET', other))).bases).toEqual([])
    // the navigation shows the page to whoever has a base there, or sees which there are
    const seen = async (who: keyof typeof people) => (await good(as(who, 'GET', '/api/v1/me'))).areas.map(({ id, sees }: any) => [id, sees.bases])
    const stranger = await addPerson(program!, 'Stefan', { finance: ['stranger'] })
    expect([await seen('sven'), await seen('nora'), await seen('ada')]).toEqual([[['finance', true]], [['sales', true]], [['finance', true], ['sales', true]]])
    expect((await call(program!, stranger, 'GET', '/api/v1/me')).body.areas).toMatchObject([{ id: 'finance', sees: { bases: false } }])
    // a base with the same name over there is another one
    await good(as('nora', 'POST', other, { id: base, title: 'Rules of Sales', owner: 'operator', searchers: ['operator'] }), 201)
    expect((await good(as('nora', 'POST', `${other}/${base}/search`, { question: 'refund' }))).parts).toEqual([])
  })

  test('a base is not deleted while an agent searches in it', async () => {
    const base = await newBase()
    const { release } = await activated({ base, name: 'deleting' })
    const refused = await as('ada', 'DELETE', `${BASES}/${base}`)
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'in_use', message: expect.stringContaining('"Ask the handbook" (deleting)') } } })
    expect((await good(as('ada', 'GET', `${BASES}/${base}`))).users).toEqual([{ package: 'deleting', kind: 'workflow', id: 'ask-deleting', title: 'Ask the handbook' }])
    // whoever only searches does not hear which agents there are
    expect((await good(as('sven', 'GET', `${BASES}/${base}`))).users).toEqual([])
    await activated({ name: 'deleting' })
    expect((await as('olga', 'GET', `${AREA}/releases/${release.id}`)).status).toBe(200)
    expect(await as('ada', 'DELETE', `${BASES}/${base}`)).toMatchObject({ status: 204 })
    expect((await as('ada', 'GET', `${BASES}/${base}`)).status).toBe(404)
  })

  test('a file comes in parts over a line that breaks, and one change brings many', async () => {
    const base = await newBase()
    const files = `${BASES}/${base}/files`
    const text = 'The refund is 80 euros for a night.\n'.repeat(2_000)
    const begun = await good(as('eddie', 'POST', `${files}?name=long.txt&size=${text.length}`, bytes(text.slice(0, 10_000))), 201)
    expect(begun).toMatchObject({ received: 10_000, size: text.length })
    const early = await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'long', file: begun.id }] })
    expect(early).toMatchObject({ status: 400, body: { error: { reason: 'bad_file', message: expect.stringContaining('is not whole') } } })
    expect((await as('eddie', 'PATCH', `${files}/${begun.id}?from=5`, bytes('x'))).status).toBe(409)
    expect(await good(as('eddie', 'PATCH', `${files}/${begun.id}?from=10000`, bytes(text.slice(10_000))))).toMatchObject({ received: text.length })
    expect(await good(as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'long', file: begun.id, address: 'https://intranet.acme.test/long' }, { name: 'short', title: 'In short', text: 'Ask Mia.' }] }), 201)).toMatchObject({ put: 2, version: 1 })
    const { documents, next } = await good(as('eddie', 'GET', `${BASES}/${base}/documents`))
    expect([documents.map(({ name, title, address, bytes: size }: any) => [name, title, address, size]), next]).toEqual([[['long', 'long', 'https://intranet.acme.test/long', text.length], ['short', 'In short', null, 8]], null])
  })

  test('what is too large, damaged or not whole is refused with a word that says what to do', async () => {
    const base = await newBase()
    const put = (query: string, body: Blob, headers?: Record<string, string>) => as('eddie', 'PUT', `${BASES}/${base}/documents?name=x&${query}`, body, headers)
    expect(await put(`size=${200 * 1024 * 1024}`, bytes('x'))).toMatchObject({ status: 413, body: { error: { reason: 'file_too_large' } } })
    expect(await put('size=5', bytes('x'))).toMatchObject({ status: 400 })
    expect(await put('', bytes(''))).toMatchObject({ status: 400 })
    expect((await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'x', text: 'y'.repeat(9 * 1024 * 1024) }] })).status).toBe(413)
    expect((await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: Array.from({ length: 201 }, (_, at) => ({ name: `n${at}`, text: 'y' })) })).status).toBe(400)
    expect((await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'a', text: 'y' }, { name: 'a', text: 'z' }] })).body.error.reason).toBe('twice')
    expect(await good(as('eddie', 'GET', `${BASES}/${base}`))).toMatchObject({ state: 'empty', latest: 0 })
    // one that nobody can read is told in the answer, and named with the reason
    expect(await good(as('eddie', 'PUT', `${BASES}/${base}/documents?name=broken&file=broken.pdf`, bytes('%PDF-1.7 nothing')))).toMatchObject({ unreadable: 1, version: null })
    expect(await good(put(`digest=${'0'.repeat(64)}`, bytes('y')))).toMatchObject({ unreadable: 1, version: null })
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/unreadable`))).toMatchObject({ documents: [{ name: 'broken', message: expect.stringMatching(/\.$/) }, { name: 'x', why: 'changed', message: expect.stringMatching(/\.$/) }] })
    // whoever has seen it takes it off the list
    expect((await as('eddie', 'DELETE', `${BASES}/${base}/unreadable?name=broken`)).status).toBe(204)
    expect(((await good(as('eddie', 'GET', `${BASES}/${base}/unreadable`))) as { documents: Array<{ name: string }> }).documents.map(({ name }) => name)).toEqual(['x'])
    expect((await as('eddie', 'DELETE', `${BASES}/${base}/unreadable`)).status).toBe(204)
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/unreadable`))).toEqual({ documents: [] })
  })

  test('whoever makes a base chooses from the roles and the packages of the area, and nobody else reads which there are (KBS-3)', async () => {
    const base = await newBase()
    const choices = `${AREA}/knowledge-base-choices`
    const { roles, packages } = await good(as('ada', 'GET', choices))
    expect(roles).toContainEqual({ role: 'editors', people: 1 })
    // the settings of the area name a role before the first of its people has signed in, and somebody chooses it for the first base (#2211)
    const named = Object.keys(program!.runtime.settings.areas.find(({ id }) => id === 'finance')!.roles)
    expect(roles.map(({ role }: { role: string }) => role)).toEqual(expect.arrayContaining(named))
    expect(named.filter((role) => roles.some((one: any) => one.role === role && one.people === 0)).length).toBeGreaterThan(0)
    // named by a base, and nobody has it
    await good(as('ada', 'PATCH', `${BASES}/${base}`, { searchers: ['clerk', 'night-watch'] }))
    expect((await good(as('olga', 'GET', choices))).roles).toContainEqual({ role: 'night-watch', people: 0 })
    expect(packages).toEqual(packages.toSorted((a: any, b: any) => (a.name < b.name ? -1 : 1)))
    for (const who of ['eddie', 'sven'] as const) expect((await as(who, 'GET', choices)).status).toBe(403)
    expect((await as('nora', 'GET', choices)).status).toBe(404)
    // times are those of the area
    expect([(await good(as('sven', 'GET', BASES))).timeZone, (await good(as('sven', 'GET', `${BASES}/${base}`))).timeZone]).toEqual(['Europe/Berlin', 'Europe/Berlin'])
  })

  test('a list says how many fit, by the kind of the file too, and all of them go in one change. Whoever looked at an older version is stopped (KBS-3)', async () => {
    const base = await newBase()
    const documents = `${BASES}/${base}/documents`
    await good(as('eddie', 'POST', `${BASES}/${base}/changes`, { put: ['north', 'south', 'west'].map((name) => ({ name: `houses/${name}`, text: `The house in the ${name}.` })) }), 201)
    await good(as('eddie', 'PUT', `${documents}?name=table&file=table.csv`, bytes('a,b\n1,2')))
    expect(await good(as('sven', 'GET', `${documents}?search=houses&limit=2`))).toMatchObject({ version: 2, count: 3, documents: [{ name: 'houses/north' }, { name: 'houses/south' }], next: 'houses/south' })
    expect((await as('sven', 'GET', `${documents}?kind=spreadsheets`)).status).toBe(400)
    const { count, documents: tables } = await good(as('sven', 'GET', `${documents}?kind=csv`))
    expect([count, tables.map(({ name }: any) => name)]).toEqual([1, ['table']])
    const change = (body: object, who: keyof typeof people = 'eddie') => as(who, 'POST', `${BASES}/${base}/changes`, body)
    // the table came after the version that they saw. The houses are as they were
    const late = await change({ removeAll: {}, seen: 1 })
    expect(late).toMatchObject({ status: 409, body: { error: { reason: 'changed', message: expect.stringMatching(/\.$/) } } })
    expect((await change({ removeAll: {} }, 'sven')).status).toBe(403)
    expect((await change({ removeAll: {}, remove: ['table'] })).status).toBe(400)
    expect((await change({ removeAll: { name: 'x' } })).status).toBe(400)
    expect(await good(change({ removeAll: { search: 'houses' }, seen: 1 }), 201)).toMatchObject({ version: 3, removed: 3 })
    expect(await good(as('sven', 'GET', documents))).toMatchObject({ count: 1, documents: [{ name: 'table', isInPart: false }], next: null })

    const compare = `${BASES}/${base}/compare`
    expect(await good(as('eddie', 'GET', `${compare}?from=1&to=3&limit=2`))).toEqual({
      added: 1, changed: 0, removed: 3, next: 'houses/south', documents: ['north', 'south'].map((name) => ({ name: `houses/${name}`, title: `houses/${name}`, what: 'removed', isOtherText: true })),
    })
    expect(await good(as('eddie', 'GET', `${compare}?from=0&to=1`))).toMatchObject({ added: 3, changed: 0, removed: 0, next: null })
    expect((await as('sven', 'GET', `${compare}?from=1&to=3`)).status).toBe(403)
    for (const query of ['from=1', 'from=x&to=2', 'from=-1&to=2', 'from=1&to=2&limit=0']) expect((await as('eddie', 'GET', `${compare}?${query}`)).status).toBe(400)
    expect((await as('eddie', 'GET', `${compare}?from=1&to=9`)).status).toBe(404)
  })

  test('an owner refuses what they have looked at, and not what has come since (#2215)', async () => {
    const base = await newBase({ owner: 'operator', needsApproval: true })
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    await good(send(base, 'late', 'A refund is late after 14 days.'))
    const refuse = (version?: number) => as('olga', 'POST', `${BASES}/${base}/refuse`, { note: 'The amount is wrong.', ...(version && { version }) })
    expect(await refuse(1)).toMatchObject({ status: 409, body: { error: { reason: 'changed', message: expect.stringContaining('Version 2 waits by now, and you have looked at version 1.') } } })
    expect(await good(as('ada', 'GET', `${BASES}/${base}`))).toMatchObject({ latest: 2, state: 'waits' })
    await good(refuse(2))
    await good(send(base, 'limits', 'The refund is 90 euros.'))
    // a program that names none refuses whatever waits
    await good(refuse())
  })

  test('as many and as long names as the form takes, all of them changed at once, go into the record of the area too (#2215)', async () => {
    const most = (letter: string) => {
      const names = (count: number) => Array.from({ length: count }, (_, at) => `${letter.repeat(61)}${String(at).padStart(3, '0')}`)
      const [roles, packages] = [names(50), names(200)]
      return { title: letter.repeat(200), about: letter.repeat(2000), labels: names(10).map((name) => name.slice(1)), examples: Array.from({ length: 10 }, (_, at) => `${at}${letter.repeat(299)}`), editors: roles, searchers: roles, agents: packages, writers: packages }
    }
    const base = await newBase(most('a'))
    const { title: _, about: __, examples: ___, ...after } = most('b')
    expect(await good(as('ada', 'PATCH', `${BASES}/${base}`, most('b')))).toMatchObject(after)
    const [event] = await program!.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['base.changed'], limit: 1 }))
    expect(event!.details).toMatchObject({ base, after })
    // a name that no package can have
    expect((await as('ada', 'PATCH', `${BASES}/${base}`, { agents: ['a'.repeat(65)] })).status).toBe(400)
  })

  test('a file that was handed in and is not wanted any more is deleted, by whoever gave it (KBS-3)', async () => {
    const base = await newBase()
    const files = `${BASES}/${base}/files`
    const { id } = await good(as('eddie', 'POST', `${files}?name=long.txt`, bytes('The refund is 80 euros.')), 201)
    expect((await as('olga', 'DELETE', `${files}/${id}`)).status).toBe(404)
    expect((await as('sven', 'DELETE', `${files}/${id}`)).status).toBe(403)
    expect((await as('eddie', 'DELETE', `${files}/${id}`)).status).toBe(204)
    expect((await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'long', file: id }] })).status).toBe(400)
    // one that a document stands for is not deleted by its address
    const kept = await good(as('eddie', 'POST', `${files}?name=long.txt`, bytes('The refund is 80 euros.')), 201)
    await good(as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'long', file: kept.id }] }), 201)
    expect(await as('eddie', 'DELETE', `${files}/${kept.id}`)).toMatchObject({ status: 409, body: { error: { reason: 'file_used', message: expect.stringContaining('knowledge base') } } })
    expect((await as('eddie', 'GET', `${BASES}/${base}/document/file?name=long`)).body).toBe('The refund is 80 euros.')
  })

  test('two people who change who may do what do not overwrite each other, and a document says who its readers are by their names (KBS-3)', async () => {
    const base = await newBase()
    const { seen } = await good(as('olga', 'GET', `${BASES}/${base}`))
    const next = await good(as('ada', 'PATCH', `${BASES}/${base}`, { searchers: ['clerk', 'support'], seen }))
    expect([next.searchers, next.seen === seen]).toEqual([['clerk', 'support'], false])
    const late = await as('olga', 'PATCH', `${BASES}/${base}`, { searchers: [], seen })
    expect(late).toMatchObject({ status: 409, body: { error: { reason: 'changed', message: expect.stringContaining('Somebody else has changed this knowledge base') } } })
    expect((await as('olga', 'PATCH', `${BASES}/${base}`, { seen })).status).toBe(400)
    // documents that come are nothing that somebody has to look at again
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    expect((await good(as('olga', 'PATCH', `${BASES}/${base}`, { searchers: ['clerk'], seen: next.seen }))).searchers).toEqual(['clerk'])

    const { id } = await good(as('sven', 'GET', '/api/v1/me'))
    expect((await as('eddie', 'PUT', `${BASES}/${base}/document/readers?name=limits`, { readers: ['role:editors', `person:${id}`, 'person:nobody'] })).status).toBe(204)
    const document = `${BASES}/${base}/document?name=limits`
    expect((await good(as('eddie', 'GET', document))).people).toEqual([{ id, name: 'Sven' }, { id: 'nobody', name: null }])
    expect(await good(as('sven', 'GET', document))).not.toHaveProperty('people')
  })

  test('two people say at the same moment who may read a document: one of them is told, and nobody gets to read it in silence (#2215)', async () => {
    const base = await newBase()
    await good(send(base, 'pay', 'The bonus is 500 euros.'))
    const set = (who: 'eddie' | 'olga', readers: string[] | null, was?: string[] | null) => as(who, 'PUT', `${BASES}/${base}/document/readers?name=pay`, { readers, ...(was !== undefined && { was }) })
    const now = async () => (await good(as('eddie', 'GET', `${BASES}/${base}/document?name=pay`))).readers ?? null
    let was: string[] | null = null
    for (let round = 0; round < 10; round++) {
      const wishes = { eddie: ['role:editors', `role:hr-${round}`], olga: ['role:editors', `role:finance-${round}`] }
      const answers: Awaited<ReturnType<typeof set>>[] = await Promise.all([set('eddie', wishes.eddie, was), set('olga', wishes.olga, was)])
      expect(answers.map(({ status }) => status).toSorted()).toEqual([204, 409])
      expect(answers.find(({ status }) => status === 409)!.body).toMatchObject({ error: { reason: 'changed', message: expect.stringContaining('Somebody else') } })
      const first: string[] = Object.values(wishes)[answers.findIndex(({ status }) => status === 204)]!
      expect(await now()).toEqual(first)
      // whoever got no answer and sends the same once more is not told that somebody else was there, in whatever order the names stand
      expect((await set('eddie', first.toReversed(), was)).status).toBe(204)
      was = first
    }
    // a program that says nothing about what it has seen writes as before
    expect([(await set('eddie', null)).status, await now()]).toEqual([204, null])
    expect((await set('eddie', null, [])).status).toBe(400)
  })

  test('a name with an umlaut is one document, whichever machine wrote it, and so is its text for the search', async () => {
    const base = await newBase()
    // as macOS writes the name of a file, and some programs the text of a PDF: the letter, and then its two points
    const asOnMac = (text: string) => encodeURIComponent(text.normalize('NFD'))
    expect(await good(as('eddie', 'PUT', `${BASES}/${base}/documents?name=${asOnMac('Rückgabe')}&file=${asOnMac('Rückgabe.md')}`, bytes('# Rückgabe\n\nFür Kühlgeräte gelten 80 Euro.'.normalize('NFD'))))).toMatchObject({ version: 1 })
    const found = (question: string) => good(as('sven', 'POST', `${BASES}/${base}/search`, { question, by: 'words' })).then(({ parts }) => parts.map(({ document }: any) => document.name))
    for (const form of ['NFC', 'NFD'] as const) expect(await found('Kühlgeräte'.normalize(form))).toEqual(['Rückgabe'])
    expect(await good(as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: ' Rückgabe ', text: '# Rückgabe\n\nFür Kühlgeräte gelten 95 Euro.' }] }), 201)).toMatchObject({ version: 2, put: 1 })
    const { documents } = await good(as('eddie', 'GET', `${BASES}/${base}/documents?search=${asOnMac('rückg')}`))
    expect(documents.map(({ name, version }: any) => [name, version])).toEqual([['Rückgabe', 2]])
    expect((await as('eddie', 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'Rückgabe', text: 'y' }, { name: 'Rückgabe'.normalize('NFD'), text: 'z' }] })).body.error.reason).toBe('twice')
  })

  test('a key does what its role may, and never stands up for a text', async () => {
    const base = await newBase({ owner: 'operator', editors: ['builder'], searchers: ['approver'], needsApproval: true })
    const [search, bring, own] = await Promise.all((['approver', 'builder', 'operator'] as const).map((role) => addKey(program!, 'finance', role)))
    const change = (key: TestCaller) => call(program!, key, 'POST', `${BASES}/${base}/changes`, { put: [{ name: 'limits', text: 'The refund is 80 euros.' }] })
    expect((await change(search!)).status).toBe(403)
    expect(await change(bring!)).toMatchObject({ status: 201, body: { version: 1, by: { kind: 'access_key', name: null } } })
    expect((await call(program!, own!, 'POST', `${BASES}/${base}/approve`, { version: 1 })).status).toBe(403)
    expect((await call(program!, search!, 'POST', `${BASES}/${base}/search`, { question: 'refund' })).body).toMatchObject({ version: 0, parts: [] })
    expect((await as('olga', 'POST', `${BASES}/${base}/approve`, { version: 1, until: '2099-12-31' })).status).toBe(204)
    expect((await call(program!, search!, 'POST', `${BASES}/${base}/search`, { question: 'refund' })).body.parts).toMatchObject([{ text: 'The refund is 80 euros.' }])
  })

  test('while somebody has stopped the area nothing new answers, and it goes on by itself afterwards', async () => {
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    const { stop } = await good(as('olga', 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at it' }), 201)
    expect(await good(send(base, 'limits', 'The refund is 95 euros.', 'eddie', '&wait=1'))).toMatchObject({ waiting: 1, version: null, endedAt: null })
    expect((await good(as('sven', 'POST', `${BASES}/${base}/search`, { question: 'refund' }))).parts).toMatchObject([{ text: 'The refund is 80 euros.' }])
    expect((await as('olga', 'DELETE', `${AREA}/stops/${stop.stopId}`, { reason: 'It is good' })).status).toBe(204)
    await until('it answers', async () => (await as('sven', 'POST', `${BASES}/${base}/search`, { question: 'refund' })).body.parts[0].text.includes('95'))
  })
})

describe('with a collector for traces beside it', () => {
  test('what people ask, what documents say, and what a base is narrowed to, stands in no log, no trace, no refusal, and a question of a person not in the database either (KBS-4)', async () => {
    const collector = startReceiver()
    try {
      await startWith(['knowledge'], (text) => text.replace('areas:\n', `telemetry:\n  openTelemetry: { url: '${collector.url}' }\nareas:\n`))
      const base = await newBase()
      await good(send(base, 'limits', '# Limits\n\nThe refund for a nightingale is 80 euros.'))
      await activated({ base })
      const { seen } = await good(as('eddie', 'GET', `${BASES}/${base}/settings`))
      await good(as('eddie', 'PATCH', `${BASES}/${base}/settings`, { seen, where: [{ field: 'bird', is: 'not_equals', values: ['flamingo'], orEmpty: true }] }))
      expect((await good(as('sven', 'POST', `${BASES}/${base}/search`, { question: 'refund for my zebrafinch' }))).parts).toHaveLength(1)
      const { run, texts } = await ask('refund for my woodpecker')
      expect(texts).toHaveLength(1)
      const refused = [
        await as('sven', 'POST', `${BASES}/${base}/search`, { question: 'zebrafinch', limit: 1_000 }), await as('sven', 'POST', `${BASES}/${base}/search`, { question: 'zebrafinch', tries: { least: 0.4 } }),
        await as('nora', 'POST', `${BASES}/${base}/search`, { question: 'zebrafinch' }), await as('eddie', 'PATCH', `${BASES}/${base}/settings`, { where: [{ field: 'bird', is: 'flamingo', values: ['flamingo'] }] }),
      ]
      expect(refused.map(({ status }) => status)).toEqual([400, 403, 404, 400])
      await until('the run is in a trace', () => JSON.stringify(collector.lines()).includes(run))
      const told = { log: t.lines, traces: collector.lines(), refused: refused.map(({ body }) => body) }
      expect(t.lines.length).toBeGreaterThan(10)
      for (const [where, what] of Object.entries(told)) expect([where, /zebrafinch|woodpecker|nightingale|flamingo/.exec(JSON.stringify(what))?.[0] ?? null]).toEqual([where, null])

      const tables = await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`
      const holding = async (word: string): Promise<string[]> => {
        const found: string[] = []
        for (const { schema, name } of tables) if ((await t.owner.unsafe(`select 1 from "${schema}"."${name}" one where one::text like '%${word}%' limit 1`)).length > 0) found.push(name)
        return found
      }
      // the question of a run is a part of its case
      expect(await holding('woodpecker')).toContain('runs')
      expect(await holding('zebrafinch')).toEqual([])
    } finally {
      await program?.stop()
      program = null
      await collector.stop()
    }
  })
})

describe('a scan and a photo (KBS-10)', () => {
  const file = (base: string, name: string, bytes: Uint8Array) => as('eddie', 'PUT', `${BASES}/${base}/documents?name=${name}&file=${name}&wait=30`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  const of = (base: string, name: string) => good(as('eddie', 'GET', `${BASES}/${base}/document?name=${name}`))
  const scan = async (): Promise<Uint8Array> => {
    const jpeg = await new Bun.Image(await madeUpPicture('table.webp').bytes()).jpeg({ quality: 80 }).bytes()
    return pdfFile([{ lines: ['Delivery notes of May'] }, { photo: { jpeg, ...(await new Bun.Image(jpeg).metadata()) } }])
  }

  test('are read where the area has the files too, and a person sees which pages a program has recognised', async () => {
    await startWith(['knowledge', 'files'])
    const base = await newBase()
    await good(file(base, 'may.pdf', await scan()))
    await good(file(base, 'note.webp', await madeUpPicture('table.webp').bytes()))
    const { parts } = await good(as('sven', 'POST', `${BASES}/${base}/search`, { question: 'hose clamp' }))
    expect(parts.map((one: any) => [one.document.name, one.place]).sort()).toEqual([['may.pdf', 'Page 2'], ['note.webp', expect.any(String)]])
    const [may, note] = [await of(base, 'may.pdf'), await of(base, 'note.webp')]
    expect(may).toMatchObject({ isInPart: false, recognised: { pages: 1, on: [2], words: expect.any(Number) } })
    expect(note.recognised).toMatchObject({ pages: 1 })
    expect(may.recognised.certainty).toBeGreaterThan(80)
    expect((await good(as('eddie', 'GET', `${BASES}/${base}/documents`))).documents.map(({ recognised }: any) => recognised.pages)).toEqual([1, 1])
  })

  test('are not read where it has only the bases: the reason is the one that it always was', async () => {
    await startWith()
    const base = await newBase()
    await good(file(base, 'may.pdf', await scan()))
    await good(file(base, 'note.webp', await madeUpPicture('table.webp').bytes()))
    expect(await of(base, 'may.pdf')).toMatchObject({ isInPart: true, recognised: null, texts: [{ place: 'Page 1', text: 'Delivery notes of May' }] })
    const { documents } = await good(as('eddie', 'GET', `${BASES}/${base}/unreadable`))
    expect(documents.map(({ name, why }: any) => [name, why])).toEqual([['note.webp', 'other_kind']])
  })
})

describe('with the switch off', () => {
  test('there is no address, no search, and a package that names a base says what it lacks', async () => {
    await startWith()
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    await activated({ base })
    const { version } = (await ask('refund')).documents[0]
    expect(version).toBe('1')
    await startWith([])
    expect((await good(as('ada', 'GET', '/api/v1/me'))).areas[0].sees).toEqual({ starts: true, runs: true })
    for (const [method, path] of [['GET', BASES], ['GET', `${BASES}/${base}`], ['GET', `${BASES}/${base}/documents`]] as const) expect((await as('ada', method, path)).status).toBe(404)
    const { release, missingFeatures } = await install({ base })
    expect(missingFeatures).toEqual(['knowledge'])
    expect((await activate(release.id)).body.error.reason).toBe('missing_features')
    // the one that was active before gets nothing out of the base any more. Its run waits, as for every system that is not there now
    const run = await begin('refund')
    await until('the step has tried it', async () => (await eventsOf(run)).some(({ type }) => type === 'action.refused'))
    expect((await eventsOf(run)).at(-1).problem.message).toContain('The connection "papers" leads to knowledge bases, and those are switched off in this area.')
    expect(JSON.stringify(await eventsOf(run))).not.toContain('80 euros')
    // on again, and everything is as it was
    await startWith()
    expect((await toldBy(run)).texts).toEqual(['The refund is 80 euros.'])
    expect((await ask('refund')).texts).toEqual(['The refund is 80 euros.'])
  })
})

describe('with a model for the agents of the area', () => {
  beforeAll(() => startWith(['knowledge'], (text) => `${text}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }\n`).then(() => {}))

  test('people may write to an agent, and may not search in its base: the release and the agent say whom it finds nothing for (#2087)', async () => {
    const base = `asked-${++count}`
    const { release, missingBases } = await install({ base, access: 'person', openTo: ['clerk', 'visitor'], name: 'advice' })
    // whoever makes the base hears at once who will need the right
    expect(missingBases).toEqual([{ base, connections: ['papers'], why: 'not_there', roles: ['clerk', 'visitor'] }])
    expect((await activate(release.id)).body.error.reason).toBe('missing_bases')

    await good(as('ada', 'POST', BASES, { id: base, title: 'Advice', owner: 'finance-head', searchers: ['clerk'], agents: ['*'] }), 201)
    const shut = [{ base, connections: ['papers'], why: 'not_for_them', roles: ['visitor'] }]
    expect((await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).missingBases).toEqual(shut)
    // it stops nobody: some may know that it is meant like this
    expect((await good(activate(release.id))).missingBases).toEqual(shut)
    const agent = async () => (await good(as('olga', 'GET', `${AREA}/agents/advice/advisor`))).agent
    expect(await agent()).toMatchObject({ problems: expect.arrayContaining(['base_closed']), closedBases: [{ base, roles: ['visitor'] }] })
    const listed = (await good(as('olga', 'GET', `${AREA}/agents`))).agents.find((one: any) => one.package === 'advice')
    expect(listed).toMatchObject({ problems: expect.arrayContaining(['base_closed']), closedBases: [{ base, roles: ['visitor'] }] })

    await good(as('ada', 'PATCH', `${BASES}/${base}`, { searchers: ['clerk', 'visitor'] }))
    expect(await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).not.toHaveProperty('missingBases')
    expect((await agent()).problems).not.toContain('base_closed')
    expect(await agent()).not.toHaveProperty('closedBases')
    // it asks as itself in another release: the rights of the people do not count, so nothing is said of them
    await good(as('ada', 'PATCH', `${BASES}/${base}`, { searchers: [] }))
    expect((await install({ base, access: 'itself', openTo: ['clerk', 'visitor'], name: 'advice-of-all' })).missingBases).toBeUndefined()
  })
})
