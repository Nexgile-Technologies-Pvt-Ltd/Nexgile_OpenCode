/**
 * The search by meaning in the whole program (#1994): a package whose read asks for it is installed, its documents are read in the background, and
 * a case finds what says the same in other words. Behind the switch `knowledge`: with it off, nothing of all this is there.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, type MeaningFinder, MeaningsAway, parseContentPolicy, processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { COMPANY_SECRET, companyServer, handbookFiles, HANDBOOK, type HandbookOptions, MadeUpHarms, type MadeUpVectorModel, madeUpModels, madeUpVectorModel, startEmbeddingVendors } from '@nexgile/agent-runtime/testing'
import { listTroubles } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'

let t: TestInstallation
let program: Program | null = null
let olga: TestCaller
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

/** One program at a time: the library of the engine allows one in a process. */
async function startWith(features: Array<'knowledge'>, model: MadeUpVectorModel | null = madeUpVectorModel(), { meanings, content, company, studio }: { meanings?: MeaningFinder; content?: ContentPolicy; /** The address of a server that is asked about what goes to a model. */ company?: string; /** The address of a Studio whose rules the Runtime takes. */ studio?: string } = {}): Promise<Program> {
  await program?.stop()
  const settings = t.settings((text) => (studio ? text.replace('https://studio.example.com', `${studio}\n  orders: [rules]`) : text))
  program = await t.start({ search: { models: madeUpModels(model) }, ...(meanings && { meanings }), ...(company && { fetch: (url, init) => (url.startsWith(company) ? fetch(url, init) : quietSignInService(url, init)) }) }, { ...settings, ...(company && { checks: [{ kind: 'http', id: 'words', name: 'Words of the company', target: { url: company, headers: {}, tls: {} }, timeoutMs: 1_000, key: Buffer.from(COMPANY_SECRET) }] }), areas: settings.areas.map((area) => ({ ...area, ...(company && { checks: { words: { places: ['to_model'], away: 'stop' } } }), features: area.id === 'finance' ? features : [], ...(content && { content }) })) })
  olga ??= await addPerson(program, 'Olga', { finance: ['operator'] })
  return program
}
async function installed(options: HandbookOptions = {}, version?: string): Promise<{ id: string; digest: string; body: Record<string, unknown> }> {
  const { status, body } = await call(program!, olga, 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles(options), ...(version && { version }) }))
  expect([status, body.error]).toEqual([201, undefined])
  return { id: body.release.id, digest: body.release.digest, body }
}
const activate = (id: string) => call(program!, olga, 'POST', `${AREA}/releases/${id}/activate`, { reason: 'It is tested' })
async function activated(options: HandbookOptions = {}): Promise<string> {
  const { id, digest } = await installed(options)
  await isRead(digest)
  expect(await activate(id)).toMatchObject({ status: 200 })
  return id
}
const isRead = (digest: string) => until('the documents are read', () => program!.runtime.search.indexer.untilReady('finance', digest, 5_000))

let count = 0
interface Told { found: Array<{ title: string; address: string; place: string; text: string }>; notes: string[]; pages: string[] }
/** Asks the workflow, and gives what it found with what the record says beside it. */
async function ask(question: string): Promise<Told> {
  const { status, body } = await call(program!, olga, 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `q-${++count}`, question } })
  expect([status, body.error]).toEqual([201, undefined])
  let run: any
  await until('the case is over', async () => (run = (await call(program!, olga, 'GET', `${AREA}/runs/${body.runId}`)).body).endedAt !== null && run.isSettled)
  expect([run.state, run.error]).toEqual(['done', null])
  const events: any[] = (await call(program!, olga, 'GET', `${AREA}/runs/${body.runId}/events`)).body.events.map(({ event }: any) => event)
  const read = events.find(({ type }) => type === 'action.done')
  return { found: read.output, notes: read.notes, pages: read.documents.map(({ page }: any) => page) }
}
const rows = async (table: string): Promise<number> => Number((await t.owner.unsafe(`select count(*)::int as n from ${table}`))[0].n)

describe('with the switch off', () => {
  test('a package without the field works as ever, and one that asks for the meaning says what it lacks', async () => {
    const model = madeUpVectorModel()
    await startWith([], model)
    const before = await installed({ by: null })
    expect(before.body).not.toHaveProperty('missingFeatures')
    expect(await activate(before.id)).toMatchObject({ status: 200 })
    expect((await ask('Erstattung')).found).toMatchObject([{ title: 'Money back', place: 'Money back > Erstattung' }])
    expect((await ask('refund')).found).toEqual([])

    const { id, body } = await installed({ by: 'both' })
    expect(body.missingFeatures).toEqual(['knowledge'])
    expect((await call(program!, olga, 'GET', `${AREA}/releases/${id}`)).body.missingFeatures).toEqual(['knowledge'])
    const refused = await activate(id)
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'missing_features', fields: [{ field: 'knowledge' }] } } })
    expect(refused.body.error.message).toBe('This release uses the part "knowledge" of the Runtime, and it is switched off in this area. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Knowledge bases". Whoever runs the Runtime can do the same with "features: [knowledge]" in its settings file.')
    // "words" is what every search does
    expect((await installed({ by: 'words' })).body).not.toHaveProperty('missingFeatures')
    expect([await rows('search_shelves'), model.calls, model.questions]).toEqual([0, [], []])
  })
})

describe('with the switch on', () => {
  test('a question in other words finds the right part with its page, and the record names the document', async () => {
    const model = madeUpVectorModel()
    await startWith(['knowledge'], model)
    const { id, digest } = await installed()
    await isRead(digest)
    // the documents were read when it was installed, and not at the first question
    expect(model.calls.flat().length).toBe(4)
    expect(await activate(id)).toMatchObject({ status: 200 })
    const { found, notes, pages } = await ask('When do I get a refund?')
    expect(found[0]).toEqual({ title: 'Money back', address: 'documents/money.md', version: expect.any(String), place: 'Money back > Erstattung', text: 'Die Erstattung kommt nach 14 Tagen.' } as never)
    expect(notes).toEqual([])
    expect(pages[0]).toBe('documents/money')
    expect((await ask('P-20')).found[0]).toMatchObject({ place: 'Money back > Parts' })
    expect((await ask('Is there a downtime?')).found[0]).toMatchObject({ title: 'When something stands still' })
  })

  test('a release that is active answers while a new one is read, and a deleted one takes its index with it', async () => {
    let open = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    let isHeld = false
    await startWith(['knowledge'], madeUpVectorModel({ before: (kind) => (kind === 'passage' && isHeld ? gate : undefined) }))
    await activated()
    isHeld = true
    const next = await installed({ documents: { ...HANDBOOK, parcels: '---\nid: parcels\ntitle: Parcels\n---\n\n# Parcels\n\nDer Versand kostet 7 Euro.\n' } })
    await until('its words are there', async () => (await program!.runtime.search.indexer.states('finance')).some(({ owner, readyAt }) => owner === next.digest && readyAt === null))
    expect((await ask('refund')).found[0]).toMatchObject({ place: 'Money back > Erstattung' })
    // activated before its documents are read, it compares words, and says so
    expect(await activate(next.id)).toMatchObject({ status: 200 })
    const early = await ask('shipping')
    expect(early.found).toEqual([])
    expect(early.notes).toEqual([expect.stringContaining('Only words were compared this time, not meanings, because the documents are still being read for that.')])
    open()
    await isRead(next.digest)
    expect((await ask('shipping')).found[0]).toMatchObject({ title: 'Parcels', text: 'Der Versand kostet 7 Euro.' })

    const third = await installed({ documents: { only: '---\nid: only\ntitle: Only\n---\n\n# Only\n\nThe price is 5 euros.\n' } })
    await isRead(third.digest)
    const has = async () => Number((await t.owner`select count(*)::int as n from search_vectors v join search_shelves s on s.area_id = v.area_id and s.id = v.shelf_id where s.owner = ${third.digest}`)[0].n)
    expect(await has()).toBe(1)
    expect(await call(program!, olga, 'POST', `${AREA}/releases/${third.id}/delete`, { reason: 'Not needed' })).toMatchObject({ status: 204 })
    // in the same step, and not when somebody looks the next time
    expect(await has()).toBe(0)
    expect(Number((await t.owner`select count(*)::int as n from search_shelves where owner = ${third.digest}`)[0].n)).toBe(0)
  })

  test('without a model the words are compared, the operators read what is missing, and with one it goes away by itself', async () => {
    await startWith(['knowledge'], null)
    const told = async () => (await program!.runtime.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code.startsWith('search.')).map(({ code }) => code)
    await until('it is told', async () => (await told()).includes('search.no_model'))
    const { found, notes } = await ask('Erstattung')
    expect(found[0]).toMatchObject({ place: 'Money back > Erstattung' })
    // a model has read this shelf before, and nobody can ask it any more
    expect(notes).toEqual([expect.stringContaining('because no model is set up for that')])
    await startWith(['knowledge'])
    await until('it is settled', async () => !(await told()).includes('search.no_model'))
    expect((await ask('refund')).notes).toEqual([])
  })

  test('switched off again, the active release goes on with its words, what was read stays, and the operators hear of it', async () => {
    await startWith(['knowledge'])
    const read = await rows('search_vectors')
    expect(read).toBeGreaterThan(0)
    t.lines.length = 0
    await startWith([])
    expect(t.lines.find(({ event }) => event === 'release_lacks')).toMatchObject({ package: 'handbook', features: 'knowledge' })
    const { found, notes } = await ask('Erstattung')
    expect(found[0]).toMatchObject({ place: 'Money back > Erstattung' })
    expect(notes).toEqual([expect.stringContaining('because these documents are not read for that here')])
    expect(await rows('search_vectors')).toBe(read)
    await startWith(['knowledge'])
    expect((await ask('refund')).notes).toEqual([])
  })

  test("a vendor's model reads no name and no address that the area hides, and while nobody can look for them, no text goes to it", async () => {
    const hides = { name: 'hide', address: 'hide', email: 'hide' } as const
    const content: ContentPolicy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, ...hides } } }
    const documents = { people: '---\nid: people\ntitle: Whom to ask\n---\n\n# Whom to ask\n\nMagdalena Hollerbach answers every question about a refund. She lives in Lindenstraße 5, 10117 Berlin, and her email is magda@example.test.\n' }
    let why: 'too_little_memory' | null = null
    const real = processMeaningFinder()
    const meanings: MeaningFinder = { find: async (texts, signal) => (why ? Promise.reject(new MeaningsAway(why)) : real.find(texts, signal)), places: (texts, signal) => real.places(texts, signal), harms: (texts, signal) => real.harms(texts, signal), whyNot: async () => why, close: () => real.close() }
    const vendor = madeUpVectorModel({ name: 'vendor@1:384', isHere: false })
    await startWith(['knowledge'], vendor, { meanings, content })
    const { id, digest } = await installed({ documents })
    await isRead(digest)
    expect(await activate(id)).toMatchObject({ status: 200 })
    expect((await ask('What does Magdalena Hollerbach say about money back?')).found[0]).toMatchObject({ title: 'Whom to ask' })
    const sent = JSON.stringify([vendor.calls, vendor.questions])
    expect(sent).not.toMatch(/Hollerbach|Magdalena|Lindenstra|magda@/)
    expect(sent).toContain('[person]')
    expect(vendor.questions).toEqual([expect.stringMatching(/\[person\].*money back/)])
    // the agent itself reads the document as it is, and the rules hide the name when a model reads it
    why = 'too_little_memory'
    const calls = vendor.calls.length
    const next = await installed({ documents: { ...documents, more: '---\nid: more\ntitle: More\n---\n\n# More\n\nMagdalena Hollerbach is away in May.\n' } })
    const states = async () => (await call(program!, olga, 'GET', `${AREA}/troubles`)).body
    await until('it is told', async () => (await program!.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code }) => code === 'search.model_away'))
    expect(JSON.stringify(await states())).not.toMatch(/Hollerbach/)
    expect(vendor.calls.length).toBe(calls)
    const words = await ask('Hollerbach refund')
    expect(words.found[0]).toMatchObject({ title: 'Whom to ask' })
    expect(words.notes).toEqual([expect.stringContaining('Only words were compared this time')])
    expect(vendor.questions).toHaveLength(1)
    why = null
    await until('it goes on by itself', () => program!.runtime.search.indexer.untilReady('finance', next.digest, 1_000))
    expect(JSON.stringify(vendor.calls)).not.toMatch(/Hollerbach|Magdalena/)
  })

  test("the rules of a package hold for the question of its runs too: a vendor's model does not read what the package keeps from its models", async () => {
    const vendor = madeUpVectorModel({ name: 'vendor@1:384', isHere: false })
    await startWith(['knowledge'], vendor)
    const files = handbookFiles()
    const head = Buffer.from(files.get('agent-package.yaml')!).toString()
    for (const [rules, isKept] of [['', false], ['content_rules: { own: [{ name: Projects, words: [Falkenhorst], places: [to_model], then: hide }] }\n', true]] as const) {
      const { status, body } = await call(program!, olga, 'POST', `${AREA}/releases`, await newRelease({ files: new Map([...files, ['agent-package.yaml', Buffer.from(head + rules)]]) }))
      expect([status, body.error]).toEqual([201, undefined])
      await isRead(body.release.digest)
      expect(await activate(body.release.id)).toMatchObject({ status: 200 })
      vendor.questions.length = 0
      await ask('What does Falkenhorst say about money back?')
      expect([rules, vendor.questions.length, vendor.questions.join().includes('Falkenhorst')]).toEqual([rules, 1, !isKept])
    }
  })

  test("a text that can hurt somebody goes to no vendor's model where a person would have to allow it, because nobody is asked about a search: it is found by its words", async () => {
    const documents = { calm: '---\nid: calm\ntitle: Whom to ask\n---\n\n# Whom to ask\n\nThe finance team answers every question about a refund.\n', letter: '---\nid: letter\ntitle: A letter\n---\n\n# A letter\n\nSomebody wrote to the depot: <threats high>.\n' }
    const vendor = madeUpVectorModel({ name: 'vendor@3:384', isHere: false })
    await startWith(['knowledge'], vendor, { meanings: new MadeUpHarms(), content: parseContentPolicy({ harm: { places: { to_model: { threats: 'ask', hate: 'note' } } } }) })
    const { id, digest } = await installed({ documents })
    await isRead(digest)
    expect(await activate(id)).toMatchObject({ status: 200 })
    expect((await ask('Who knows about money back, you <hate low>?')).found[0]).toMatchObject({ title: 'Whom to ask' })
    expect((await ask('depot <threats high>')).found[0]).toMatchObject({ title: 'A letter' })
    expect(JSON.stringify(vendor.calls)).toContain('finance team')
    expect(JSON.stringify([vendor.calls, vendor.questions])).not.toContain('<threats')
    expect(vendor.questions).toEqual([expect.stringContaining('money back')])
  })

  test("a server of the company looks at what goes to a vendor's model too: what it hides or stops does not go there, and while it is away nothing does", async () => {
    const documents = { people: '---\nid: people\ntitle: Whom to ask\n---\n\n# Whom to ask\n\nProject Bluebird answers every question about a refund.\n', secret: '---\nid: secret\ntitle: Secret\n---\n\n# Secret\n\nProject Nightingale is only for the board.\n' }
    const server = await companyServer(({ value }) => (String(value).includes('Nightingale') ? { decision: 'stop', reason: 'Only for the board.' } : { decision: 'go_on', hide: String(value).includes('Bluebird') ? [{ words: 'Project Bluebird' }] : [] }))
    const vendor = madeUpVectorModel({ name: 'vendor@2:384', isHere: false })
    await startWith(['knowledge'], vendor, { company: server.url })
    const { id, digest } = await installed({ documents })
    await isRead(digest)
    expect(await activate(id)).toMatchObject({ status: 200 })
    expect((await ask('What does Project Bluebird say about money back?')).found[0]).toMatchObject({ title: 'Whom to ask' })
    expect(server.asked.length).toBeGreaterThan(2)
    expect(server.asked[0]).toMatchObject({ place: 'to_model', area: 'finance' })
    expect(JSON.stringify([vendor.calls, vendor.questions])).not.toMatch(/Bluebird|Nightingale/)
    expect(vendor.questions).toHaveLength(1)
    // the document that stays here is found by its words, and so is everything while nobody answers
    expect((await ask('Nightingale')).found[0]).toMatchObject({ title: 'Secret' })
    server.fails({ status: 503 })
    const asked = vendor.questions.length
    const words = await ask('Bluebird refund')
    expect(words.found[0]).toMatchObject({ title: 'Whom to ask' })
    expect(words.notes).toEqual([expect.stringContaining('Only words were compared this time')])
    expect(vendor.questions).toHaveLength(asked)
    await server.stop()
  })

  test('a rule of a unit in Studio that does not allow the model holds here too: nothing goes to it, and the words are compared', async () => {
    const studio = new MadeUpStudio(systemClock)
    const server = studio.serve()
    try {
      const vendor = madeUpVectorModel({ name: 'vendor@3:384', isHere: false })
      await startWith(['knowledge'], vendor, { studio: server.url })
      studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
      await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings((text) => text.replace('https://studio.example.com', server.url)), { out: () => {}, err: (text) => expect(text).toBe('') }, t.env)
      const says = async (models: string[] | null) => {
        studio.rule([{ unit: 'Europe', packages: null, models, connections: { only: null, not: [] }, content: [] }])
        await until('the program has the rules', () => (program!.runtime.studioRules!.whyNotModelIn('finance', vendor.called) === null) === (models === null))
      }
      const { id, digest } = await installed()
      await isRead(digest)
      expect(await activate(id)).toMatchObject({ status: 200 })
      await says(['another-model'])
      const sent = [vendor.calls.length, vendor.questions.length]
      const { found, notes } = await ask('When is the Erstattung?')
      expect(found[0]).toMatchObject({ place: 'Money back > Erstattung' })
      expect(notes).toEqual([expect.stringContaining('Only words were compared this time')])
      const next = await installed({ documents: { ...HANDBOOK, parcels: '---\nid: parcels\ntitle: Parcels\n---\n\n# Parcels\n\nDer Versand kostet 7 Euro.\n' } })
      await until('the operators read why', async () => (await program!.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code, message }) => code === 'search.model_away' && message.includes('The rules of "Europe" in Studio do not allow it.')))
      expect([vendor.calls.length, vendor.questions.length]).toEqual(sent)
      // and for the model that reads the best parts of a knowledge base again (#1997)
      const read: string[] = []
      ;(program!.runtime.search.models as ReturnType<typeof madeUpModels>).sorter = { name: 'vendor/reader', called: ['reader'], isHere: false, labels: [], reads: 50, letters: null, withinMs: 5_000, scores: async (question, texts) => (read.push(question), texts.map(() => 0.5)) }
      const sorted = async () => (await program!.runtime.search.search.ask({ areaId: 'finance', shelf: { kind: 'release', owner: digest }, question: 'Erstattung vacation', by: 'words', limit: 5, how: { meaning: 0.6, least: 0, once: false, sort: true } }))!
      expect([(await sorted()).notSorted, read]).toEqual(['away', []])
      await says(null)
      expect([(await sorted()).sortedBy, read]).toEqual(['vendor/reader', ['Erstattung vacation']])
      await until('it goes on by itself', () => program!.runtime.search.indexer.untilReady('finance', next.digest, 1_000))
      expect((await ask('When is the Erstattung?')).notes).toEqual([])
    } finally {
      await program?.stop()
      program = null
      await t.owner`delete from studio_link`
      await server.stop()
    }
  })

  test('no question and no text of a document stands in the log', async () => {
    expect(JSON.stringify(t.lines)).not.toMatch(/Erstattung|refund\?|14 Tagen|downtime|Hollerbach|Lindenstra|Bluebird|Nightingale/)
  })
})

test('an administrator names the model in the Console: the documents are read at once with it, and the questions go to it', async () => {
  await program?.stop()
  const vendors = startEmbeddingVendors()
  const own = await createInstallation(
    (text) => `${text}models:
  connections:
    house: { kind: openai-compatible, address: "${vendors.address}/v1", key: { env: VECTOR_KEY } }
    writes: { kind: anthropic, key: { env: VECTOR_KEY } }
  areas:
    finance: { embedding: { connection: house, model: text-embedding-3-small, dimensions: 512 } }
`,
  )
  try {
    const settings = own.settings()
    program = await own.start({ env: { VECTOR_KEY: 'made-up-key' }, fetch: (url, init) => (String(url).startsWith(vendors.address) ? fetch(url, init) : quietSignInService(url, init)) }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: ['knowledge', 'settings'] })) })
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
    await activated()
    expect((await ask('When do I get a refund?')).found[0]).toMatchObject({ place: 'Money back > Erstattung' })
    const choose = (value: unknown, replaces: number | null = null) => call(program!, ada, 'PUT', `${AREA}/settings/models.embedding`, { value, replaces, reason: 'A better one' })
    expect(await choose({ connection: 'writes', model: 'x' })).toMatchObject({ status: 400, body: { error: { reason: 'not_usable', fields: [{ field: 'value.connection' }] } } })
    expect(await choose({ connection: 'house', model: 'text-embedding-3-large', dimensions: 256 })).toMatchObject({ status: 200, body: { state: 'changed' } })
    const digests = async () => (await program!.runtime.search.indexer.states('finance')).map(({ model, readyAt }) => [model?.split('/').at(-1), readyAt !== null])
    // far sooner than the indexer looks by itself
    const begun = performance.now()
    await until('the new model has read them, and what the old one made is gone', async () => JSON.stringify(await digests()) === '[["text-embedding-3-large:256",true]]')
    expect(performance.now() - begun).toBeLessThan(10_000)
    const { found, notes } = await ask('When do I get a refund?')
    expect(found[0]).toMatchObject({ place: 'Money back > Erstattung' })
    // a vendor's model has no least likeness, so there is always more
    expect(notes).toEqual(['There is more than this: a limit cut it.'])
    expect(vendors.seen.at(-1)!.body).toMatchObject({ model: 'text-embedding-3-large', dimensions: 256 })
    expect(vendors.refused).toEqual([])
    expect(JSON.stringify(own.lines)).not.toContain('made-up-key')
    // what it has read costs money, and stands with its account and on the page Cost: seven tokens for each text, as the vendor says
    const read = vendors.seen.reduce((count, { body }) => count + [body.input].flat().length * 7, 0)
    const sums = async () => (await call(program!, olga, 'GET', `${AREA}/costs/by-account`)).body.accounts
    await until('all is counted', async () => (await sums())[0]?.total.tokensIn === read)
    expect(await sums()).toMatchObject([{ connection: 'house', isShared: false, total: { calls: vendors.seen.length, callsWithoutPrice: vendors.seen.length, costUsd: '0' } }])
    const beside = (await call(program!, olga, 'GET', `${AREA}/costs/beside-runs?from=2027-01-01&to=2036-01-01`)).body
    expect(JSON.stringify(beside)).toContain('"what":"search"')
  } finally {
    await own.drop()
    program = null
    await vendors.close()
  }
})

test('a stop of the model of the search, or of its connection, holds the questions and the documents, and both go on when it is over', async () => {
  await program?.stop()
  const vendors = startEmbeddingVendors()
  const own = await createInstallation(
    (text) => `${text}models:
  connections:
    house: { kind: openai-compatible, address: "${vendors.address}/v1", key: { env: VECTOR_KEY } }
  areas:
    finance: { embedding: { connection: house, model: text-embedding-3-small, dimensions: 512 } }
`,
  )
  try {
    const settings = own.settings()
    program = await own.start({ env: { VECTOR_KEY: 'made-up-key' }, fetch: (url, init) => (String(url).startsWith(vendors.address) ? fetch(url, init) : quietSignInService(url, init)) }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: ['knowledge'] })) })
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    await activated()
    const stops = `${AREA}/stops`
    const told = async () => (await program!.runtime.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'search.model_away').map(({ message }) => message)
    for (const [covers, id, parcels] of [['model', 'text-embedding-3-small', 'Der Versand kostet 7 Euro.'], ['connection', 'house', 'Der Versand kostet 9 Euro.']] as const) {
      const asked = `When is the Erstattung of the ${covers}?`
      const stopped = await call(program, olga, 'POST', stops, { covers, id, form: 'pause', reason: 'It costs too much.' })
      expect(stopped).toMatchObject({ status: 201, body: { covered: true } })
      vendors.reset()
      const { found, notes } = await ask(asked)
      expect(found[0]).toMatchObject({ place: 'Money back > Erstattung' })
      expect(notes).toEqual([expect.stringContaining('because somebody has stopped the model that does it')])
      const next = await installed({ documents: { ...HANDBOOK, parcels: `---\nid: parcels\ntitle: Parcels\n---\n\n# Parcels\n\n${parcels}\n` } }, `2.0.${covers.length}`)
      await until('the operators read why', async () => (await told()).length > 0)
      expect(await told()).toEqual([expect.stringContaining(`gives no vectors. Somebody has stopped the ${covers} "${id}".`)])
      expect(await program.runtime.search.indexer.untilReady('finance', next.digest, 500)).toBe(false)
      expect(vendors.seen).toEqual([])
      expect(await call(program, olga, 'DELETE', `${stops}/${stopped.body.stop.stopId}`, { reason: 'It may go on.' })).toMatchObject({ status: 204 })
      // it looks again by itself, without anybody who rings
      await until('the new documents are read', async () => (await program!.runtime.search.indexer.states('finance')).every(({ readyAt }) => readyAt !== null), 30_000)
      await until('nothing is told any more', async () => (await told()).length === 0)
      expect((await ask(asked)).notes.join()).not.toContain('Only words were compared')
      expect(vendors.seen.length).toBeGreaterThan(1)
    }
    // the log says it once for each stop, however long it lasts
    expect(own.lines.filter(({ event, code }) => event === 'search_model_away' && code === 'stopped').length).toBeLessThanOrEqual(4)
  } finally {
    await own.drop()
    await vendors.close()
    program = null
  }
}, 120_000)
