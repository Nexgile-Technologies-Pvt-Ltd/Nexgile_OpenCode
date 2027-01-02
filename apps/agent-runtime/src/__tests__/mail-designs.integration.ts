/** The designs of the organisation for emails in the whole program (STP-3, #2171): the page of an area, who may do what, Studio, and an email that goes out. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { designFile, FRONT, GREEN, RED } from '@nexgile/agent-runtime/mail-designs/testing'
import { newRulesKey } from '@nexgile/agent-runtime/organization-rules/testing'
import { pairRuntime } from '@nexgile/agent-runtime/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import type { PartsBase, Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import { studioPart } from '../studio-part.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const PARTS = ({ studio }: PartsBase) => (studio ? [studioPart(studio, { studioCounter: { isTaken: false } as never })] : [])
let t: TestInstallation
let settings: Settings
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let programs: Program[] = []
beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => withFeatures('flows')(text).replace('https://studio.example.com', server.url))
  settings = t.settings()
  await (await t.start({ parts: () => [] }, settings)).stop()
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
})
const start = async (own = settings) => {
  const program = await t.start({ parts: PARTS }, own)
  programs.push(program)
  return program
}
afterEach(async () => {
  await Promise.all(programs.map((program) => program.stop()))
  programs = []
  await t.owner`truncate mail_designs, mail_design_choices, mail_fronts`
  await t.owner`delete from studio_link`
})

const PAGE = '/api/v1/areas/finance/mail-designs'
const REASON = 'Our suppliers know this look.'
const by = RELEASE_KEY.signer
const upload = async (program: Program, who: TestCaller, file: Uint8Array, area = 'finance') => call(program, who, 'POST', `/api/v1/areas/${area}/mail-designs/versions`, new Blob([file as never], { type: 'application/json' }))
const everywhere = (program: Program) => addPerson(program, 'admin', { finance: ['administrator'], sales: ['administrator'] })
const choose = (program: Program, who: TestCaller, design: string | null, seen: string | null = null) => call(program, who, 'PUT', `${PAGE}/choice`, { design, seen, reason: REASON })

describe('the page of an area', () => {
  test('nothing at first; a design is brought, chosen, allowed its page in front, looked at, and taken away', async () => {
    const program = await start()
    const admin = await everywhere(program)
    expect((await call(program, admin, 'GET', PAGE)).body).toMatchObject({ designs: [], choice: null, fronts: [], studio: null, mayBring: true })
    expect((await upload(program, admin, await designFile(by, 'suppliers', 3))).body.designs).toMatchObject([
      { name: 'suppliers', title: 'Title of suppliers', number: 3, through: { kind: 'person', name: expect.any(String) }, notUsed: null, look: { colours: GREEN.colours, hasLogo: true, isOwnHtml: false, front: FRONT } },
    ])
    const chosen = await choose(program, admin, 'suppliers')
    expect(chosen.body).toMatchObject({ outcome: 'done', designs: { choice: { design: 'suppliers', reason: REASON } } })
    // whoever has the page of before them is told
    expect((await choose(program, admin, null)).body.outcome).toBe('changed')
    expect((await choose(program, admin, 'nobody-has-it', chosen.body.designs.choice.setAt)).body.outcome).toBe('gone')
    expect((await call(program, admin, 'PUT', `${PAGE}/fronts`, { address: FRONT, reason: REASON })).body).toMatchObject({ outcome: 'done', designs: { fronts: [{ address: FRONT, reason: REASON }] } })
    const wrong = await call(program, admin, 'PUT', `${PAGE}/fronts`, { address: 'https://www.northwind.test/?who=1', reason: REASON })
    expect([wrong.status, wrong.body.error.reason, wrong.body.error.fields[0].field]).toEqual([400, 'no_page', 'address'])
    expect((await call(program, admin, 'POST', `${PAGE}/fronts/forbid`, { address: FRONT, reason: REASON })).body).toMatchObject({ outcome: 'done', designs: { fronts: [] } })
    expect((await call(program, admin, 'POST', `${PAGE}/suppliers/remove`, { reason: REASON })).body).toMatchObject({ outcome: 'done', designs: { designs: [], choice: { design: 'suppliers' } } })
    const events = await t.owner`select type from area_events where type like 'mail_%' order by number`
    expect(events.map(({ type }: { type: string }) => type)).toEqual(['mail_design.taken', 'mail_design.chosen', 'mail_front.allowed', 'mail_front.forbidden', 'mail_design.removed'])
  })

  test('an email with made-up words is shown closed, and as a file outside of a frame', async () => {
    const program = await start()
    const admin = await everywhere(program)
    await upload(program, admin, await designFile(by, 'suppliers', 3))
    const shown = async (dest: string) => await call(program, admin, 'GET', `${PAGE}/suppliers/shown?language=de`, undefined, { 'sec-fetch-dest': dest })
    const frame = await shown('iframe')
    expect([frame.status, frame.headers.get('content-security-policy'), frame.headers.get('content-disposition')]).toEqual([200, expect.stringContaining("sandbox; default-src 'none'"), null])
    for (const part of ['Northwind Einkauf', 'Stimmt dieser Preis?', 'src="data:image/png;base64,']) expect(frame.body).toContain(part)
    const alone = (await shown('document')).headers
    expect([alone.get('content-type'), alone.get('content-disposition')]).toEqual(['application/octet-stream', expect.stringContaining('attachment; filename="design.html"')])
  })

  test('who may what: only who administers every area brings a file, and the other area hears nothing of this one', async () => {
    const program = await start()
    const one = await addPerson(program, 'one', { finance: ['administrator'] })
    const file = await designFile(by, 'suppliers', 3)
    expect([(await upload(program, one, file)).status, (await call(program, one, 'GET', PAGE)).body.mayBring]).toEqual([403, false])
    const admin = await everywhere(program)
    await upload(program, admin, file)
    expect((await call(program, one, 'POST', `${PAGE}/suppliers/remove`, { reason: REASON })).status).toBe(403)
    expect((await choose(program, one, 'suppliers')).body.outcome).toBe('done')
    const other = await addPerson(program, 'other', { sales: ['administrator'] })
    for (const path of [PAGE, `${PAGE}/suppliers/shown`]) expect((await call(program, other, 'GET', path)).status).toBe(404)
    // the design is of the whole Runtime, what the area has chosen is not
    expect((await call(program, other, 'GET', PAGE.replace('finance', 'sales'))).body).toMatchObject({ designs: [{ name: 'suppliers' }], choice: null, mayBring: false })
    for (const role of ['operator', 'builder', 'auditor']) {
      const who = await addPerson(program, role, { finance: [role] })
      expect([role, (await call(program, who, 'GET', PAGE)).status, (await choose(program, who, null)).status]).toEqual([role, 200, 403])
    }
  })

  test('a file that is refused says why', async () => {
    const program = await start()
    const admin = await everywhere(program)
    const stranger = await newRulesKey('Somebody')
    const refused = async (file: Uint8Array) => {
      const { status, body } = await upload(program, admin, file)
      return [status, body.error?.reason]
    }
    expect(await refused(new TextEncoder().encode('{}'))).toEqual([400, 'not_design'])
    expect(await refused(await designFile(stranger.signer, 'suppliers', 1))).toEqual([400, 'unknown_key'])
    await upload(program, admin, await designFile(by, 'suppliers', 3))
    expect(await refused(await designFile(by, 'suppliers', 2))).toEqual([409, 'older_number'])
    expect(await refused(await designFile(by, 'claims', 1, RED, { organization: { id: 'org-other', name: 'Other' } }))).toEqual([409, 'other_organization'])
  })

  test('with the part switched off, no address of it is there', async () => {
    const off = t.settings((text) => text.replace(/^ {4}features:.*\n/gm, ''), ['flows'])
    const program = await start(off)
    const admin = await everywhere(program)
    const { status, body } = await call(program, admin, 'GET', PAGE)
    expect([status, body.error.code]).toEqual([404, 'not_found'])
  })
})

describe('from Studio', () => {
  test('a design that is in use there is here by itself, and nobody takes it away here', async () => {
    const program = await start()
    const admin = await everywhere(program)
    studio.codes.set('ABCD-EFGH-JKMN-PQRS', 'Northwind')
    await pairRuntime({ store: program.runtime.store, clock: systemClock, keys: settings.encryptionKeys, fetch, address: server.url }, { code: 'ABCD-EFGH-JKMN-PQRS', version: '1.0.0', by: admin.id })
    await studio.offerDesigns(await designFile(by, 'suppliers', 3))
    await until('the design of Studio is here', async () => (await call(program, admin, 'GET', PAGE)).body.designs.length === 1, 20_000)
    expect((await call(program, admin, 'GET', PAGE)).body).toMatchObject({ designs: [{ name: 'suppliers', number: 3, through: { kind: 'studio', name: null } }], studio: { organization: 'Northwind' } })
    const refused = await call(program, admin, 'POST', `${PAGE}/suppliers/remove`, { reason: REASON })
    expect([refused.status, refused.body.error.reason]).toEqual([409, 'of_studio'])
  }, 40_000)

  test('a design whose key does not count here is named, and comes once two administrators trust the key', async () => {
    const program = await start({ ...settings, studio: { ...settings.studio!, onPages: true } })
    const [admin, second] = [await everywhere(program), await addPerson(program, 'second', { finance: ['administrator'], sales: ['administrator'] })]
    const auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
    const other = await newRulesKey('Northwind')
    studio.publish([], [{ name: 'Northwind', publicKey: other.trusted.public_key, replacedAt: null }])
    await studio.offerDesigns(await designFile(other.signer, 'suppliers', 3), await designFile(by, 'claims', 1))
    studio.codes.set('ABCD-EFGH-JKMN-PQRT', 'Northwind')
    await pairRuntime({ store: program.runtime.store, clock: systemClock, keys: settings.encryptionKeys, fetch, address: server.url }, { code: 'ABCD-EFGH-JKMN-PQRT', version: '1.0.0', by: admin.id })
    const seen = async (who = admin) => (await call(program, who, 'GET', PAGE)).body
    await until('the design with a known key is here', async () => (await seen()).designs.length === 1, 20_000)
    const waiting = [{ name: 'suppliers', title: 'Title of suppliers', number: 3 }]
    expect([(await seen()).studio, (await seen(auditor)).studio]).toEqual(Array(2).fill({ organization: 'Northwind', isSignerTrusted: false, isOnPages: true, waiting }))

    const asked = await call(program, admin, 'POST', '/api/v1/areas/finance/studio/keys', { name: 'Northwind', publicKey: other.trusted.public_key, reason: 'Ours' })
    const [{ request }] = asked.body.requests
    expect((await call(program, second, 'POST', `/api/v1/areas/finance/studio/keys/requests/${request}/agree`, { reason: 'I compared it' })).status).toBe(200)
    // at once, and not when it would be tried again ten minutes later
    await until('the design with the new key is here', async () => (await seen()).designs.length === 2, 20_000)
    expect((await seen()).studio).toEqual({ organization: 'Northwind', isSignerTrusted: true, isOnPages: true, waiting: [] })
  }, 60_000)
})
