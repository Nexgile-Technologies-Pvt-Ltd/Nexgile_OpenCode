/**
 * What the projects of an organisation offer to each other (FLW-5, #2066), on PostgreSQL through platform-api: a release is signed and says from then
 * on which packages may use which of its flows and agents. Every answer is parsed with its schema.
 * Run by `bun run test:platform studio/packages` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { offersTo, type PackageOffer } from '@nexgile/agent-spec/others'
import { type AgentPackage, ExpectsSchema } from '@nexgile/agent-spec/schema'
import { STUDIO_PACKAGES_LIMITS as L, StudioPackageList, StudioPackageReleases } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('packages')
  A = r.m.c.members.A
  await r.haveKey()
}, 120_000)
beforeEach(() => {
  r.m.w.clock.now += 61_000
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

const at = (rest = '', orgId = r.m.c.orgA.id) => `/api/v1/orgs/${orgId}/studio/packages${rest}`
const get = (rest: string, who: Person = A.viewer, orgId?: string): Promise<Answer> => r.m.w.call(who, 'GET', at(rest, orgId))
async function list(caller: string, who?: Person): Promise<StudioPackageList> {
  const { status, body, text } = await get(`?caller=${caller}`, who)
  expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioPackageList.parse(body)
}
async function releases(name: string, caller: string, who?: Person): Promise<StudioPackageReleases> {
  const { status, body, text } = await get(`/${name}?caller=${caller}`, who)
  expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioPackageReleases.parse(body)
}
const one = async (name: string, caller: string, who?: Person) => (await list(caller, who)).packages.find((all) => all.name === name)

const filesNamed = (name: string, change: Record<string, (text: string) => string> = {}) =>
  REFUND.map((file) => ({ ...file, content: (change[file.path] ?? ((text) => text))(file.path === HEAD ? file.content.replace('name: refund', `name: ${name}`) : file.content) }))
const opened = (to: string) => ({ 'workflows/refund.yaml': (text: string) => text.replace('triggers:\n', `open_to: [${to}]\ntriggers:\n`) })
async function signed(id: string): Promise<string> {
  const { id: release } = await r.ask(id)
  await r.approve(id, release)
  await r.sign(id, release)
  return release
}

/** Releases as they stand after they were signed, for what needs many of them: one that was signed is copied. */
async function copies(from: string, all: ReadonlyArray<{ name: string; version: string; offers: readonly PackageOffer[] | null; project?: string; state?: string; forTests?: boolean; at?: Date }>): Promise<string[]> {
  const rows = all.map((row) => ({ id: Bun.randomUUIDv7(), project: null, state: 'published', forTests: false, at: new Date(r.m.w.clock.now), ...row }))
  await r.m.w.t.admin`
    insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_at, asked_words, reviewed_at, reviewed_words, statement, signed_with, published_at, file_digest, file_bytes, offers, taken_back_at, taken_back_words)
    select (one->>'id')::uuid, r.org_id, coalesce((one->>'project')::uuid, r.project_id), 1, one->>'name', one->>'version', r.digest, (one->>'forTests')::boolean, one->>'state', r.report_id, r.asked_at, 'A copy', r.reviewed_at, 'A copy', r.statement,
      r.signed_with, (one->>'at')::timestamptz, r.file_digest, 1, nullif(one->'offers', 'null'), case when one->>'state' = 'taken_back' then now() end, case when one->>'state' = 'taken_back' then 'A mistake' end
    from studio_releases r cross join jsonb_array_elements(${{ rows }}::jsonb->'rows') one where r.id = ${from}`
  return rows.map(({ id }) => id)
}
const FLOW: PackageOffer = { kind: 'workflow', id: 'check-customer', title: 'Check the customer', openTo: ['new-offer'], expects: { input: { type: 'object', properties: { customerId: { type: 'string' } } } } }

describe('a release that was signed', () => {
  test('offers its flows and agents to the packages that they name, in the shape that a step expects, and nothing to others', async () => {
    const id = await r.ready(filesNamed('packages-first', opened('new-offer, other-shop')))
    // nobody can use what is not signed
    expect(await one('packages-first', 'new-offer')).toBeUndefined()
    expect((await get('/packages-first?caller=new-offer')).status).toBe(404)
    await signed(id)
    const { files } = await r.files(id)
    const model = readPackage(files).package.model as AgentPackage
    const offers = offersTo(model, 'new-offer')
    expect(offers.map(({ id: flow }) => flow)).toEqual(['refund'])
    for (const caller of ['new-offer', 'other-shop']) {
      expect(await one('packages-first', caller)).toEqual({ name: 'packages-first', title: expect.any(String), projectId: id, unit: null, version: model.manifest.version, offers: JSON.parse(JSON.stringify(offers)) })
      expect(offers).toMatchObject([{ kind: 'workflow', id: 'refund', title: 'Refund a customer' }])
      const known = await releases('packages-first', caller)
      expect(known.releases).toEqual([{ version: model.manifest.version, publishedAt: expect.any(String), offers: JSON.parse(JSON.stringify(offers)) }])
      // as it goes into the file of the package that calls
      expect(ExpectsSchema.parse(known.releases[0]!.offers[0]!.expects)).toMatchObject({ input: { required: ['invoiceId', 'letter'] }, changes: true })
    }
    // it is there with its name, for who writes `open_to`, and without a word about what others may use
    expect(await one('packages-first', 'stranger')).toMatchObject({ projectId: id, offers: [] })
    expect((await releases('packages-first', 'stranger')).releases.map((release) => release.offers)).toEqual([[]])
    // and nobody calls their own package
    expect(await one('packages-first', 'packages-first')).toBeUndefined()

    // what the next one offers is its own
    await r.number(id, '2.0.0')
    await r.m.save(id, [{ path: 'workflows/refund.yaml', content: new TextDecoder().decode(files.get('workflows/refund.yaml')).replace('open_to: [new-offer, other-shop]\n', '') }], [])
    await r.addReport(id)
    const second = await signed(id)
    const both = await releases('packages-first', 'new-offer')
    expect(both.releases.map(({ version, offers: of }) => [version, of.length])).toEqual([['2.0.0', 0], [model.manifest.version, 1]])
    // the package can still be chosen, with the release that has something for the caller
    expect(await one('packages-first', 'new-offer')).toMatchObject({ version: model.manifest.version, offers: [{ id: 'refund' }] })
    expect(await one('packages-first', 'stranger')).toMatchObject({ version: '2.0.0', offers: [] })
    expect((await r.m.w.t.admin`select offers from studio_releases where id = ${second}`) as unknown[]).toEqual([{ offers: null }])
  })
})

test('the fields stand in the order in which somebody has to fill them in, also inside of others, although the database forgets it', async () => {
  const id = await r.ready(filesNamed('packages-order'))
  const from = await signed(id)
  const text = { type: 'string' }
  const line = { type: 'object', properties: { total: text, of: text, a: text }, required: ['total', 'of'] }
  const input = { type: 'object', properties: { customerId: text, amount: text, note: text, lines: { type: 'array', items: line } }, required: ['customerId', 'amount', 'lines', 'gone'] }
  await copies(from, [{ name: 'packages-ordered', version: '1.0.0', offers: [{ ...FLOW, expects: { input, output: line } as never }] }])
  const { expects } = (await one('packages-ordered', 'new-offer'))!.offers[0]! as unknown as { expects: { input: typeof input; output: typeof line } }
  expect(Object.keys(expects.input.properties)).toEqual(['customerId', 'amount', 'lines', 'note'])
  expect(Object.keys(expects.input.properties.lines.items.properties)).toEqual(['total', 'of', 'a'])
  expect(Object.keys(expects.output.properties)).toEqual(['total', 'of', 'a'])
  expect(expects).toEqual({ input, output: line })
  expect((await releases('packages-ordered', 'new-offer')).releases[0]!.offers[0]!.expects).toEqual(expects)
})

describe('which releases are there', () => {
  let id = ''
  let from = ''
  beforeAll(async () => {
    id = await r.ready(filesNamed('packages-many'))
    from = await signed(id)
  }, 120_000)

  test('the newest by its number, without drafts for tests, without one that was taken back, and without a deleted project', async () => {
    const gone = await r.m.project(filesNamed('packages-gone'))
    expect((await r.m.w.call(A.editor, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${gone}`)).status).toBeLessThan(300)
    await copies(from, [
      { name: 'numbers', version: '3.9.0', offers: [FLOW] },
      { name: 'numbers', version: '3.10.0', offers: [{ ...FLOW, title: 'The newest' }], at: new Date(r.m.w.clock.now - 1_000) },
      { name: 'numbers', version: '3.10.0-draft.2', offers: [{ ...FLOW, title: 'A draft' }] },
      { name: 'numbers', version: '4.0.0', offers: [FLOW], state: 'taken_back' },
      { name: 'numbers', version: '5.0.0', offers: [FLOW], forTests: true },
      { name: 'of-a-deleted-project', version: '1.0.0', offers: [FLOW], project: gone },
    ])
    expect(await one('numbers', 'new-offer')).toMatchObject({ version: '3.10.0', offers: [{ title: 'The newest' }] })
    expect((await releases('numbers', 'new-offer')).releases.map(({ version }) => version)).toEqual(['3.10.0', '3.10.0-draft.2', '3.9.0'])
    expect(await one('of-a-deleted-project', 'new-offer')).toBeUndefined()
    expect((await get('/of-a-deleted-project?caller=new-offer')).status).toBe(404)
  })

  test('a project that is shut to somebody is not there for them, and the answer is the one for a name that nobody has', async () => {
    const shut = await r.m.project(filesNamed('packages-shut'))
    await copies(from, [{ name: 'packages-shut', version: '1.0.0', offers: [FLOW], project: shut }])
    expect(await one('packages-shut', 'new-offer')).toMatchObject({ projectId: shut })
    expect((await r.m.w.call(A.editor, 'PUT', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${shut}/access`, { access: 'people', was: 'everyone' })).status).toBe(200)
    expect(await one('packages-shut', 'new-offer')).toBeUndefined()
    expect(await one('packages-shut', 'new-offer', A.editor)).toMatchObject({ projectId: shut })
    const [there, nowhere] = [await get('/packages-shut?caller=new-offer'), await get('/packages-nobody?caller=new-offer')]
    const said = ({ status, body }: Answer) => [status, body.error.code, body.error.message]
    expect(said(there)).toEqual(said(nowhere))
    expect(there.status).toBe(404)
  })

  test('another organisation hears nothing of them, and has its own', async () => {
    const { owner } = r.m.c.members.B
    expect((await get('?caller=new-offer', owner)).status).toBe(404)
    expect((await get('/packages-many?caller=new-offer', owner)).status).toBe(404)
    const own = await get('?caller=new-offer', owner, r.m.c.orgB.id)
    expect([own.status, own.body]).toEqual([200, { packages: [], more: false }])
    expect((await get('/packages-many?caller=new-offer', owner, r.m.c.orgB.id)).status).toBe(404)
  })

  test('a request has to say for which package it asks', async () => {
    for (const query of ['', '?caller=', '?caller=New%20Offer', `?caller=${'a'.repeat(65)}`, '?caller=new-offer&more=1']) expect([query, (await get(query)).status]).toEqual([query, 400])
    expect((await get('/Not%20A%20Name?caller=new-offer')).status).toBe(400)
  })

  test('a thousand packages, and those that offer something come first', async () => {
    const names = Array.from({ length: L.packages + 5 }, (_, n) => `aaa-${String(n).padStart(4, '0')}`)
    await copies(from, names.map((name, n) => ({ name, version: '1.0.0', offers: n % 2 === 0 ? [FLOW] : null })))
    const times: number[] = []
    let all: StudioPackageList | undefined
    for (let n = 0; n < 20; n++) {
      r.m.w.clock.now += 1_000
      const from = performance.now()
      all = await list('new-offer')
      times.push(performance.now() - from)
    }
    expect(all!.packages).toHaveLength(L.packages)
    expect(all!.more).toBe(true)
    const firstWithout = all!.packages.findIndex(({ offers }) => offers.length === 0)
    expect(all!.packages.slice(firstWithout).some(({ offers }) => offers.length > 0)).toBe(false)
    expect(firstWithout).toBeGreaterThan(L.packages / 2)
    const p95 = times.toSorted((a, b) => a - b)[18]!
    console.log(`[packages] ${L.packages} packages in ${p95.toFixed(0)} ms (p95)`)
    expect(p95).toBeLessThan(600)
  })

  test('large shapes: the newest release is always there, and older ones as long as there is room', async () => {
    const wide = { type: 'object', properties: Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`field${n}`, { type: 'string', description: 'x'.repeat(2_000) }])) }
    const offers = Array.from({ length: 10 }, (_, n) => ({ ...FLOW, id: `flow-${n}`, expects: { input: wide } })) as unknown as PackageOffer[]
    await copies(from, Array.from({ length: 8 }, (_, n) => ({ name: 'wide', version: `1.${n}.0`, offers })))
    const { releases: shown } = await releases('wide', 'new-offer')
    expect(shown[0]!.version).toBe('1.7.0')
    const room = Math.floor(L.answer / JSON.stringify(shown[0]!.offers).length)
    expect(shown.length).toBe(room)
    // the same holds for many packages
    await copies(from, Array.from({ length: 6 }, (_, n) => ({ name: `wide-${n}`, version: '1.0.0', offers: offers.map((offer) => ({ ...offer, openTo: ['wide-caller'] })) })))
    const all = await list('wide-caller')
    expect([all.packages.length, all.more]).toEqual([room, true])
  })
})
