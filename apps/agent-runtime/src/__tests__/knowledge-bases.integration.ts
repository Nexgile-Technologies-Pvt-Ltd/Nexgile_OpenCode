/**
 * Knowledge bases in the whole program (KBS-2, #1995): somebody sends documents, the workflows of two packages find them without a release, and
 * the record of a run opens the version that it read. Behind the switch `knowledge`: with it off, nothing of all this is there.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type HandbookOptions, handbookFiles, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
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
async function startWith(features: Array<'knowledge'> = ['knowledge']): Promise<Program> {
  await program?.stop()
  const settings = t.settings()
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
const begin = async (question: string, workflow = 'ask'): Promise<string> => (await good(as('olga', 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `q-${++count}`, question } }), 201)).runId
const eventsOf = async (runId: string): Promise<any[]> => (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map(({ event }: any) => event)
const ask = async (question: string, workflow?: string): Promise<Told> => toldBy(await begin(question, workflow))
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

describe('with the switch off', () => {
  test('there is no address, no search, and a package that names a base says what it lacks', async () => {
    await startWith()
    const base = await newBase()
    await good(send(base, 'limits', 'The refund is 80 euros.'))
    await activated({ base })
    const { version } = (await ask('refund')).documents[0]
    expect(version).toBe('1')
    await startWith([])
    for (const [method, path] of [['GET', BASES], ['GET', `${BASES}/${base}`], ['GET', `${BASES}/${base}/documents`]] as const) expect((await as('ada', method, path)).status).toBe(404)
    const { release, missingFeatures } = await install({ base })
    expect(missingFeatures).toEqual(['knowledge'])
    expect((await activate(release.id)).body.error.reason).toBe('missing_features')
    // the one that was active before gets nothing out of the base any more. Its run waits, as for every system that is not there now
    const run = await begin('refund')
    await until('the step has tried it', async () => (await eventsOf(run)).some(({ type }) => type === 'action.refused'))
    expect((await eventsOf(run)).at(-1).problem.message).toContain('The connection "papers" leads to a knowledge base, and those are switched off in this area.')
    expect(JSON.stringify(await eventsOf(run))).not.toContain('80 euros')
    // on again, and everything is as it was
    await startWith()
    expect((await toldBy(run)).texts).toEqual(['The refund is 80 euros.'])
    expect((await ask('refund')).texts).toEqual(['The refund is 80 euros.'])
  })
})
