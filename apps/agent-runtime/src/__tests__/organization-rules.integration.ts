/** The rules of the whole organisation in the whole program (SAF-1, #2033): the page, the command beside a program that runs, and Studio. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { digestOfRules, newRulesKey, rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { leaveStudio, pairRuntime } from '@nexgile/agent-runtime/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { AREA_FEATURES } from '../features.ts'
import type { PartsBase, Program } from '../program.ts'
import { readRulesCommand, rulesCommand } from '../rules-command.ts'
import type { Settings } from '../settings.ts'
import { studioPart } from '../studio-part.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const MODELS = `checks:
  house: { kind: http, url: https://checks.example.com/look, secret: { env: CHECK_SECRET } }
models:
  connections:
    vendor: { kind: anthropic, address: https://models.example.com, key: { env: MODEL_KEY }, labels: [eu] }
    other: { kind: anthropic, address: https://models.example.com, key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: vendor, model: made-up-large, prices: { input: "3.00", output: "15.00" } }
    sales:
      main: { connection: other, model: made-up-small, prices: { input: "3.00", output: "15.00" } }
`
const PARTS = ({ organizationRulesPart, areaSettingsPart, studio }: PartsBase) => [organizationRulesPart, areaSettingsPart, ...(studio ? [studioPart(studio, { studioCounter: { isTaken: false } as never })] : [])]
let t: TestInstallation
let settings: Settings
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
beforeAll(async () => {
  server = studio.serve()
  // `connectionHosts` names the made-up host: no test asks the internet whether a name is there
  t = await createInstallation((text) => withFeatures(...AREA_FEATURES)(text).replace('https://studio.example.com', server.url).replace(/^( {2}sales:\n)/m, '$1    connectionHosts: [models.example.org]\n') + MODELS)
  Object.assign(t.env, { MODEL_KEY: 'made-up', CHECK_SECRET: Buffer.alloc(32, 9).toString('base64') })
  settings = t.settings()
  await (await t.start({ parts: () => [] }, settings)).stop()
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
})
let programs: Program[] = []
const start = async (own = settings) => {
  const program = await t.start({ parts: PARTS, checksWith: async () => Response.json({ findings: [] }) }, own)
  programs.push(program)
  return program
}
afterEach(async () => {
  await Promise.all(programs.map((program) => program.stop()))
  programs = []
  studio.contentRules = null
  await t.owner`truncate organization_rules`
  await t.owner`update areas set organization_rules = 0`
  await t.owner`delete from troubles`
  await t.owner`delete from area_settings`
  await t.owner`update areas set settings_number = 0`
  await t.owner`delete from studio_link`
})

const RULES = '/api/v1/areas/finance/organization-rules'
const by = RELEASE_KEY.signer
const HIDES: OrganizationRules = { content: { places: { input: { birth_date: 'hide' }, to_model: { birth_date: 'hide' } }, own: [{ name: 'Project names', words: ['Bluebird'], then: 'refuse', secret: true }] } }
const upload = async (program: Program, who: TestCaller, number: number, rules: OrganizationRules = HIDES, more = {}) => call(program, who, 'POST', `${RULES}/versions`, new Blob([await rulesFile(by, number, rules, more) as never], { type: 'application/json' }))
const everywhere = (program: Program, name = 'admin') => addPerson(program, name, { finance: ['administrator'], sales: ['administrator'] })
const look = (program: Program, area: string, value: string) => program.runtime.content.check({ areaId: area, caseId: 'case', place: 'input', value })
const BORN = 'I was born on 9 November 1970.'
async function command(line: string[], own = settings) {
  const out: string[] = []
  const err: string[] = []
  const code = await rulesCommand(readRulesCommand(line)!, own, { out: (text) => out.push(text), err: (text) => err.push(text) }, t.env)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

describe('on the page', () => {
  test('a version from its file holds in every area at once; the page says where it comes from, and each line whose it is', async () => {
    const program = await start()
    const admin = await everywhere(program)
    expect((await call(program, admin, 'GET', RULES)).body).toEqual({ version: null, notHeld: [], takes: null, isLocked: false, choice: null, studio: null, offered: null, mayDecide: true })
    expect((await look(program, 'sales', BORN)).value).toBe(BORN)
    const { status, body } = await upload(program, admin, 8)
    expect({ status, body }).toEqual({
      status: 200,
      body: {
        version: { number: 8, organization: 'Acme', approvedAt: '2027-01-01T00:00:00.000Z', reason: 'why 8', writtenBy: ['person:adam@acme.test'], approvedBy: 'person:olivia@acme.test', digest: expect.stringMatching(/^[0-9a-f]{64}$/), takenAt: expect.any(String), through: { kind: 'person', name: 'admin' }, models: null, memory: null, outside: null, clouds: null },
        notHeld: [], takes: null, isLocked: false, choice: null, studio: null, offered: null, mayDecide: true,
      },
    })
    for (const area of ['finance', 'sales']) {
      expect((await look(program, area, BORN)).value).not.toContain('1970')
      expect((await look(program, area, 'What about Bluebird?')).verdict).toBe('refuse')
    }
    const { content } = (await call(program, admin, 'GET', '/api/v1/areas/sales')).body
    expect(content.places.input.birth_date).toBe('hide')
    expect(content.organization).toEqual({ name: 'Acme', number: 8, from: ['places.input.birth_date', 'places.to_model.birth_date', 'own.0'], harm: null, leftOut: { readable: [], shownToPeople: [] } })
    // the words of a rule are nowhere to be read
    expect(JSON.stringify([content, body])).not.toContain('Bluebird')
  })

  test('what agents may speak about, and texts without sense, stand there whose they are and who can say it (GRD-5)', async () => {
    const program = await start()
    const admin = await everywhere(program)
    const onlyTopics = { topics: [{ name: 'Parcels', about: 'Where a parcel is.', examples: ['Where is it?'] }], says: 'I help with parcels.' }
    const pageOf = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}`)).body.content
    expect(await pageOf('sales')).toMatchObject({ onlyTopics: [], sense: null })
    expect((await upload(program, admin, 8, { content: { onlyTopics, sense: {} } })).status).toBe(200)
    const { organization, ...content } = await pageOf('sales')
    expect(content).toMatchObject({
      onlyTopics: [{ topics: onlyTopics.topics, sure: 'usual', several: 'allowed_part', then: 'say', says: { any: 'I help with parcels.' }, away: 'go_on' }], sense: { least: '0.8', then: 'ask_again', says: null }, topicsBy: null,
    })
    expect(organization.from.toSorted()).toEqual(['onlyTopics.0', 'sense'])
  })

  test('and the next page says so, also when another copy of the Runtime answers that has not looked since', async () => {
    const program = await start()
    const second = await t.start({ parts: () => [] }, settings)
    programs.push(second)
    const admin = await everywhere(program)
    expect((await upload(program, admin, 8, { ...HIDES, models: { names: ['made-up-large'] }, memory: { services: ['vertex', 'house'] } })).status).toBe(200)
    // a service that this program does not know has its id, and nothing is offered under it
    expect((await call(second, admin, 'GET', RULES)).body.version).toMatchObject({ number: 8, memory: { services: [{ id: 'vertex', title: 'Vertex AI Memory Bank' }, { id: 'house', title: 'house' }] } })
    expect((await upload(program, admin, 9, { ...HIDES, models: { names: ['made-up-large'] } })).status).toBe(200)
    expect((await call(second, admin, 'GET', '/api/v1/areas/sales')).body.content.organization).toMatchObject({ number: 9 })
    expect((await call(program, admin, 'PUT', `${RULES}/from-studio`, { takes: false, reason: 'We take each one by hand' })).status).toBe(200)
    expect((await call(second, admin, 'GET', RULES)).body).toMatchObject({ version: { number: 9 }, choice: { reason: 'We take each one by hand' } })
  })

  test('only for whoever administers every area; everybody else reads, and an area without the part has no such page', async () => {
    const program = await start()
    const [one, viewer, stranger] = [await addPerson(program, 'one', { finance: ['administrator'], sales: ['operator'] }), await addPerson(program, 'viewer', { finance: ['auditor'] }), await addPerson(program, 'stranger', { sales: ['administrator'] })]
    expect(await upload(program, one, 8)).toMatchObject({ status: 403, body: { error: { reason: 'not_every_area' } } })
    expect(await call(program, one, 'PUT', `${RULES}/from-studio`, { takes: true, reason: 'x' })).toMatchObject({ status: 403, body: { error: { reason: 'not_every_area' } } })
    expect(await upload(program, viewer, 8)).toMatchObject({ status: 403 })
    expect(await upload(program, stranger, 8)).toMatchObject({ status: 404 })
    expect((await call(program, one, 'GET', RULES)).body.mayDecide).toBe(false)
    expect((await call(program, viewer, 'GET', RULES)).body).toMatchObject({ version: null, mayDecide: false })
    expect(program.runtime.organizationRules.held).toBeNull()
    await program.stop()
    const without = await start(t.settings((text) => text.replaceAll('organization_rules, ', ''), ['organization_rules']))
    expect((await call(without, await everywhere(without), 'GET', RULES)).status).toBe(404)
  })

  test('refused, with a word for programs: another key, an older number, another organisation, no such file, too large', async () => {
    const program = await start()
    const admin = await everywhere(program)
    await upload(program, admin, 8)
    const send = async (file: Uint8Array) => {
      const { status, body } = await call(program, admin, 'POST', `${RULES}/versions`, new Blob([file as never], { type: 'application/json' }))
      return [status, body.error?.reason ?? body.error?.code]
    }
    expect(await send(await rulesFile((await newRulesKey('x')).signer, 9))).toEqual([400, 'unknown_key'])
    expect(await send(await rulesFile(by, 7))).toEqual([409, 'older_number'])
    expect(await send(await rulesFile(by, 9, HIDES, { organization: { id: 'globex', name: 'Globex' } }))).toEqual([409, 'other_organization'])
    expect(await send(new TextEncoder().encode('{"places": {}}'))).toEqual([400, 'not_rules'])
    expect(await send(new Uint8Array(7_000_000))).toEqual([413, 'too_large'])
    expect((await upload(program, admin, 8)).status).toBe(200)
    expect(program.runtime.organizationRules.held?.version.number).toBe(8)
  })

  test('the settings file decides about Studio: then no page does', async () => {
    const program = await start(t.settings((text) => text.replace(server.url, `${server.url}\n  contentRules: false`)))
    const admin = await everywhere(program)
    expect(await call(program, admin, 'PUT', `${RULES}/from-studio`, { takes: true, reason: 'x' })).toMatchObject({ status: 409, body: { error: { reason: 'locked' } } })
    expect((await call(program, admin, 'GET', RULES)).body).toMatchObject({ takes: false, isLocked: true, choice: null })
    // a file by hand is another way in, and stays open
    expect((await upload(program, admin, 1)).status).toBe(200)
  })
})

test('an area cannot make them looser: not in the file, not in the Console, and what it says of its own stays its own', async () => {
  const looser = t.settings((text) => text.replace('    name: Sales', '    name: Sales\n    content:\n      places: { input: { birth_date: let_through, email: hide } }\n      shownToPeople: [birth_date, email]'))
  const program = await start(looser)
  const admin = await everywhere(program)
  await upload(program, admin, 8, { content: { ...HIDES.content, shownToPeople: [], topics: [{ name: 'Takeovers', about: 'Plans to buy another company', then: 'refuse' }] } })
  expect((await look(program, 'sales', BORN)).value).not.toContain('1970')
  const setting = async () => (await call(program, admin, 'GET', '/api/v1/areas/sales/settings')).body.settings.find(({ name }: { name: string }) => name === 'content')
  // what the page of the area changes is what the area has said, without a word of the organisation in it
  expect((await setting()).value.places.input).toMatchObject({ birth_date: 'let_through', email: 'hide' })
  expect(JSON.stringify(await setting())).not.toContain('Bluebird')
  const { value } = await setting()
  const changed = await call(program, admin, 'PUT', '/api/v1/areas/sales/settings/content', { value: { ...value, places: { ...value.places, input: { ...value.places.input, phone: 'hide' } } }, replaces: null, reason: 'Phones too' })
  expect(changed.status).toBe(200)
  const { content } = (await call(program, admin, 'GET', '/api/v1/areas/sales')).body
  expect(content.places.input).toMatchObject({ birth_date: 'hide', email: 'hide', phone: 'hide' })
  expect(content.shownToPeople).toEqual(['email'])
  expect(content.organization).toMatchObject({ from: ['places.input.birth_date', 'places.to_model.birth_date', 'own.0', 'topics.0'], leftOut: { readable: [], shownToPeople: ['birth_date'] } })
  // no model of the area can look for the topic, so it does not hold, and everybody hears it
  expect((await call(program, admin, 'GET', '/api/v1/areas/sales/organization-rules')).body.notHeld).toEqual([{ what: 'content.topics', why: 'no_judge' }])
  await until('the operators hear it', async () => (await t.owner`select area_id from troubles where code = 'rules.not_held' order by area_id`).length === 2)
})

test('the models: another one than the organisation allows gets no word, in a run that goes on too, until the area names one that is allowed', async () => {
  const program = await start()
  const admin = await everywhere(program)
  const ask = (area: string) => program.runtime.models.call({ areaId: area, runId: 'run', releaseDigest: 'a'.repeat(64), role: 'main', instructions: 'x', messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Hello' }] }], tools: [], schema: null } as never)
  await upload(program, admin, 8, { models: { names: ['made-up-*'], labels: ['eu'] } })
  const refused = await ask('sales')
  expect(refused).toMatchObject({ kind: 'failed', code: 'not_for_agent', tries: [], message: expect.stringContaining('The rules of the organization ask for a connection with the label "eu", which this one does not have in the settings file.') })
  expect((await call(program, admin, 'GET', RULES)).body.version.models).toEqual({ names: ['made-up-*'], labels: ['eu'], notFrom: [], notIn: [] })
  await upload(program, admin, 9, { models: { names: ['another-*'] } })
  expect(await ask('finance')).toMatchObject({ kind: 'failed', code: 'not_for_agent', message: expect.stringContaining('do not allow the model "made-up-large"') })
})

test('the models: what an administrator of an area says about their own connection and their own deployment opens no way around the rules', async () => {
  const program = await start()
  const admin = await everywhere(program)
  const ask = () => program.runtime.models.call({ areaId: 'sales', runId: 'run', releaseDigest: 'a'.repeat(64), role: 'main', instructions: 'x', messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Hello' }] }], tools: [], schema: null } as never, new AbortController().signal)
  const inSales = async () => (await call(program, admin, 'GET', '/api/v1/areas/sales/models')).body.roles[0].models[0]
  let replaces: number | null = null
  const save = async (name: string, value: unknown) => {
    const { status, body } = await call(program, admin, 'PUT', `/api/v1/areas/sales/settings/${name}`, { value, replaces: name === 'models.main' ? replaces : null, reason: 'For a test' })
    if (status === 200 && name === 'models.main') replaces = body.number
    return { status, says: JSON.stringify(body) }
  }
  const prices = { input: '3.00', output: '15.00' }
  // the connection says that it has the label, which only the settings file can promise to the organisation
  expect((await save('modelConnections.mine', { kind: 'openai-compatible', address: 'https://models.example.org/v1', key: 'none', labels: ['eu'] })).status).toBe(200)
  expect((await save('models.main', { connection: 'mine', model: 'made-up-letters', knownAs: 'another-large', prices })).status).toBe(200)
  await upload(program, admin, 8, { models: { labels: ['eu'] } })
  expect(await ask()).toMatchObject({ kind: 'failed', code: 'not_for_agent', tries: [], message: expect.stringContaining('the label "eu", which this one does not have in the settings file.') })
  expect(await inSales()).toMatchObject({ connection: 'mine', notAllowed: { labels: ['eu'] } })
  const other = await save('models.main', { connection: 'mine', model: 'made-up-small', prices })
  expect(other.status).toBe(400)
  expect(other.says).toContain('which the rules of the organisation ask for')
  // a deployment that somebody gave an allowed name is still the model that it is
  await upload(program, admin, 9, { models: { names: ['made-up-*'] } })
  expect(await ask()).toMatchObject({ kind: 'failed', code: 'not_for_agent', tries: [], message: expect.stringContaining('do not allow the model "another-large"') })
  expect(await inSales()).toMatchObject({ model: 'made-up-letters', knownAs: 'another-large', notAllowed: { labels: [], makers: [], places: [] } })
  // what the role had before does not hold up another change, and nobody can choose the next one that is not allowed
  expect((await save('models.main', { connection: 'mine', model: 'made-up-letters', knownAs: 'another-large', prices: { ...prices, input: '4.00' } })).status).toBe(200)
  const wrong = await save('models.main', { connection: 'mine', model: 'made-up-letters', knownAs: 'another-small', prices })
  expect(wrong.status).toBe(400)
  expect(wrong.says).toContain('knownAs')
  expect(wrong.says).toContain('is not allowed by the rules of the organisation')
  expect((await save('models.main', { connection: 'mine', model: 'made-up-letters', knownAs: 'made-up-large', prices })).status).toBe(200)
  expect(await inSales()).toMatchObject({ model: 'made-up-letters', knownAs: 'made-up-large', notAllowed: null })
})

test('the models: a maker and a place that the organisation forbids get no word, also behind a service that sends it on, and nobody can choose them (BLD-1)', async () => {
  const program = await start()
  const admin = await everywhere(program)
  const ask = () => program.runtime.models.call({ areaId: 'sales', runId: 'run', releaseDigest: 'a'.repeat(64), role: 'main', instructions: 'x', messages: [{ role: 'user', parts: [{ kind: 'text', text: 'Hello' }] }], tools: [], schema: null } as never, new AbortController().signal)
  let replaces: number | null = null
  const save = async (name: string, value: unknown) => {
    const { status, body } = await call(program, admin, 'PUT', `/api/v1/areas/sales/settings/${name}`, { value, replaces: name === 'models.main' ? replaces : null, reason: 'For a test' })
    if (status === 200 && name === 'models.main') replaces = body.number
    return { status, says: JSON.stringify(body) }
  }
  const main = (connection: string, model: string) => save('models.main', { connection, model, prices: { input: '3.00', output: '15.00' } })
  // no key is asked for: whatever goes out would be seen as a try
  for (const [name, address] of [['swift', 'https://api.groq.com/openai/v1'], ['deep', 'https://api.deepseek.com'], ['router', 'https://openrouter.ai/api/v1']] as const) expect((await save(`modelConnections.${name}`, { kind: 'openai-compatible', address, key: 'none' })).status).toBe(200)
  expect((await main('swift', 'openai/gpt-oss-120b')).status).toBe(200)
  await upload(program, admin, 8, { models: { notFrom: ['groq'], notIn: ['china'] } })
  expect((await call(program, admin, 'GET', RULES)).body.version.models).toEqual({ names: null, labels: [], notFrom: ['groq'], notIn: ['china'] })
  expect(await ask()).toMatchObject({ kind: 'failed', code: 'not_for_agent', tries: [], message: expect.stringContaining('The rules of the organization keep every text from Groq, and what is sent to this model can go there.') })
  expect((await call(program, admin, 'GET', '/api/v1/areas/sales/models')).body.roles[0].models[0]).toMatchObject({ notAllowed: { labels: [], makers: ['groq'], places: [] } })
  for (const [connection, model, says] of [['deep', 'deepseek-flash', 'can send a text to China, and'], ['router', 'openai/gpt-oss-120b', 'can send a text to Groq or China, and'], ['router', 'openai/gpt-6', 'can send a text to China, and']] as const) {
    const refused = await main(connection, model)
    expect(refused).toMatchObject({ status: 400, says: expect.stringContaining(says) })
  }
  await upload(program, admin, 9, { models: { notFrom: ['groq'] } })
  expect(await main('router', 'openai/gpt-oss-120b')).toMatchObject({ status: 400 })
  // what its maker and the clouds alone have cannot come to Groq
  expect(await main('router', 'openai/gpt-6')).toMatchObject({ status: 200 })
  expect((await call(program, admin, 'GET', '/api/v1/areas/sales/models')).body.roles[0].models[0]).toMatchObject({ model: 'openai/gpt-6', notAllowed: null })
})

test('a server of the organisation is asked in every area, and one that is not set up is named', async () => {
  const program = await start()
  const admin = await everywhere(program)
  await upload(program, admin, 8, { checks: { http: { away: 'stop' }, 'model-armor': { places: ['input'] } } })
  const { content } = (await call(program, admin, 'GET', '/api/v1/areas/sales')).body
  expect(content.checks).toMatchObject([{ id: 'house', isAsked: true, away: 'stop' }])
  expect(content.organization.from).toEqual(['checks.house'])
  expect((await call(program, admin, 'GET', RULES)).body.notHeld).toEqual([{ what: 'checks.model-armor', why: 'no_server' }])
})

describe('the command on the server', () => {
  test('takes a file, and a program that runs works with it within seconds; ends it; says how it is', async () => {
    const [{ last }] = await t.owner`select coalesce(max(number), 0)::int as last from area_events where area_id = 'sales'`
    const [program, second] = [await start(), await start()]
    const file = join(t.folder, 'rules-8.json')
    writeFileSync(file, await rulesFile(by, 8, HIDES))
    expect(await command(['status'])).toEqual({ code: 1, err: '', out: 'No version of the rules of an organization holds here. Every area has only the rules of its own.\nNobody has decided whether new versions of Studio come in by themselves.' })
    expect(await command(['take', '--file', file, '--by', 'Otto'])).toMatchObject({ code: 0, err: '', out: expect.stringMatching(/^Taken: version 8 holds in every area of this Runtime\.[^]*Version 8 of the rules of "Acme" holds in every area\. Approved on 2027-01-01T00:00:00Z by person:olivia@acme\.test, written by person:adam@acme\.test: "why 8"\nTaken on .* by server:Otto\./) })
    for (const one of [program, second]) await until('it holds there', async () => !(await look(one, 'sales', BORN)).value.toString().includes('1970'))
    const admin = await everywhere(program)
    expect((await call(program, admin, 'GET', RULES)).body.version.through).toEqual({ kind: 'server', name: 'Otto' })
    expect(await command(['take', '--file', file])).toMatchObject({ code: 0, out: expect.stringContaining('Version 8 holds here already.') })
    expect(await command(['studio', '--takes', 'yes', '--reason', 'We follow'])).toMatchObject({ code: 0 })
    expect(await command(['end', '--reason', 'We were sold', '--by', 'Otto'])).toMatchObject({ code: 0, out: expect.stringContaining('New versions of Studio still come in by themselves.') })
    await until('it ended there', async () => (await look(second, 'sales', BORN)).value === BORN)
    expect(await command(['end', '--reason', 'x'])).toEqual({ code: 1, out: '', err: 'No version holds here.' })
    const events = await t.owner`select type, details from area_events where area_id = 'sales' and number > ${last} and type like 'organization_rules.%' order by number`
    expect(events.map(({ type, details }: { type: string; details: unknown }) => [type, typeof details === 'string' ? JSON.parse(details) : details])).toEqual([
      ['organization_rules.taken', { number: 8, organization: 'org-acme', digest: expect.any(String), by: 'server:Otto', reason: 'why 8' }],
      ['organization_rules.choice', { takes: true, by: expect.stringMatching(/^server:/), reason: 'We follow' }],
      ['organization_rules.ended', { by: 'server:Otto', reason: 'We were sold' }],
    ])
  })

  test('says why it takes nothing, and does not begin with half of a command', async () => {
    const file = join(t.folder, 'other.json')
    writeFileSync(file, await rulesFile((await newRulesKey('x')).signer, 1))
    expect(await command(['take', '--file', file])).toMatchObject({ code: 1, err: expect.stringMatching(/^Not taken \(unknown_key\): /) })
    expect(await command(['take', '--file', join(t.folder, 'nowhere.json')])).toEqual({ code: 1, out: '', err: `${join(t.folder, 'nowhere.json')} cannot be read (ENOENT).` })
    expect(await command(['studio', '--takes', 'no', '--reason', 'x'], t.settings((text) => text.replace(server.url, `${server.url}\n  contentRules: true`)))).toEqual({ code: 1, out: '', err: 'The settings file decides this: "studio.contentRules" is true.' })
    for (const wrong of [[], ['take'], ['studio', '--takes', 'maybe', '--reason', 'x'], ['studio', '--takes', 'yes'], ['end'], ['end', '--reason', ' '], ['status', '--by', 'x'], ['toString'], ['take', '--file', 'a', 'b']]) expect(readRulesCommand(wrong)).toBeNull()
  })
})

test('from Studio: an administrator says yes on the page, the version holds a moment later, and a program with a revoked key keeps it', async () => {
  studio.codes.set('AAAA-BBBB-CCCC-EEEE', 'Acme')
  await pairRuntime({ store: (await start()).runtime.store, clock: systemClock, keys: settings.encryptionKeys, fetch: fetch as never, address: server.url }, { code: 'AAAA-BBBB-CCCC-EEEE', version: '1.0.0', by: 'sam' })
  const program = await start()
  const admin = await everywhere(program)
  const file = await rulesFile(by, 8, HIDES)
  studio.offerRules(8, await digestOfRules(file), file)
  await until('it is offered', async () => (await call(program, admin, 'GET', RULES)).body.offered?.problem === 'undecided', 20_000)
  expect((await call(program, admin, 'GET', RULES)).body).toMatchObject({ version: null, takes: null, studio: { organization: 'Acme' } })
  const said = await call(program, admin, 'PUT', `${RULES}/from-studio`, { takes: true, reason: 'We follow the organization' })
  expect(said.body).toMatchObject({ takes: true, choice: { by: { kind: 'person', name: 'admin' }, reason: 'We follow the organization' } })
  await until('it holds', async () => (await call(program, admin, 'GET', RULES)).body.version?.through.kind === 'studio')
  expect((await look(program, 'sales', BORN)).value).not.toContain('1970')
  await Promise.all(programs.map((one) => one.stop()))
  const { public_key } = RELEASE_KEY.trust
  const revoked = await start(t.settings((text) => `${text}releases:\n  keys:\n    - { name: Test, publicKey: "${public_key.trim().split('\n').join('\\n')}", state: revoked }\n`))
  expect(revoked.runtime.organizationRules.held?.version.number).toBe(8)
  await leaveStudio(revoked.runtime.store)
}, 60_000)
