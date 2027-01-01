/**
 * STP-3 on PostgreSQL: the designs for emails of an organisation, from the first draft to the signed file, and who may do what.
 * Run by `bun run test:platform studio/mail-designs/__tests__/steps`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { verifyDesign, type MailDesign } from '@nexgile/agent-spec/mail-designs'
import { generateKeys, keySigner } from '@nexgile/agent-spec/release'
import { STUDIO_MAIL_DESIGN_LIMITS as L, StudioMailDesign, StudioMailDesignList, StudioMailDesignStatement, StudioMailDesignTested, StudioSigning } from '@nexgile/platform-client'
import { z } from 'zod'
import { setClosed } from '../../../modules/installation/gate.ts'
import { EmailTransientError } from '../../../notifications/email/provider.ts'
import { closePackageReading } from '../../reading/index.ts'
import { designsWorld, type DesignsWorld, GREEN, LOGO, OWN } from './designs-world.ts'

setDefaultTimeout(120_000)

let s: DesignsWorld
beforeAll(async () => {
  s = await designsWorld('mail-designs')
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.deps.studioLink.close()
  await s?.r.m.w.close()
})

const FRONT = 'https://ask.acme.test/answers'
const own = (html: string, more: Partial<MailDesign> = {}): MailDesign => ({ ...GREEN, html, ...more })
const reads = async (id: string, number: number) => {
  const { key } = await s.r.key()
  return verifyDesign((await s.file(id, number)).bytes, { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], now: new Date(s.r.m.w.clock.now), organization: { id: s.r.m.c.orgA.id, name: 'Acme' } })
}

describe('a design', () => {
  test('begins with the name of the organisation, is changed, taken into use and signed, and its file says exactly this', async () => {
    const begun = await s.create('suppliers', { title: 'For suppliers' })
    expect(begun).toMatchObject({
      revision: 1, used: null, versions: [], next: 1, mayWrite: true, info: { name: 'suppliers', title: 'For suppliers', number: null, waiting: null, hasDraft: true },
      draft: { title: 'For suppliers', backTo: null, checked: { taken: [], more: 0, problems: [], isReady: true }, changed: { by: { id: s.A.admin.userId } } },
    })
    expect((begun.draft!.design as MailDesign).texts.en!.header.length).toBeGreaterThan(0)
    const saved = await s.save(begun.info.id, GREEN, 'For our suppliers')
    expect(saved).toMatchObject({ revision: 2, draft: { title: 'For our suppliers', design: GREEN }, info: { colours: { header: '#14532d', button: '#166534' } } })
    const used = await s.step(begun.info.id, 'draft/use')
    expect(used).toMatchObject({ draft: null, next: 2, used: { number: 1, design: GREEN }, info: { number: 1, hasDraft: false, title: 'For our suppliers' }, versions: [{ number: 1, title: 'For our suppliers', taken: { by: { id: s.A.admin.userId } }, signed: { by: { id: s.A.admin.userId } } }] })
    const file = await s.file(begun.info.id, 1)
    expect([file.status, file.name]).toEqual([200, expect.stringContaining('mail-design-suppliers-1.json')])
    expect(await reads(begun.info.id, 1)).toMatchObject({ ok: true, version: { id: 'suppliers', title: 'For our suppliers', number: 1, design: GREEN, digest: used.versions[0]!.signed!.digest, by: `person:${s.A.admin.email}` } })
    expect((await s.list()).designs).toMatchObject([{ name: 'suppliers', number: 1, hasDraft: false }])
    expect((await s.audits(begun.info.id)).map(({ action, details }) => [action, details.number ?? details.revision ?? null])).toEqual([
      ['studio.mail_design.created', null], ['studio.mail_design.saved', 2], ['studio.mail_design.taken', 1], ['studio.mail_design.signed', 1],
    ])
  })

  test('an own HTML is cleaned: what was taken out is named with its line, and what goes out does not have it', async () => {
    const { info } = await s.create('own')
    const dirty = `${OWN}\n<script>alert(1)</script>\n<p>More</p>\n<img src="https://elsewhere.test/a.png">`
    const { draft } = await s.save(info.id, own(dirty))
    expect(draft!.checked).toMatchObject({ taken: [{ line: 7, what: 'script' }, { line: 9, what: 'picture' }], problems: [], isReady: true })
    // the draft keeps what somebody has written
    expect((draft!.design as MailDesign).html).toBe(dirty)
    const used = await s.step(info.id, 'draft/use')
    const html = (used.used!.design as MailDesign).html!
    expect(html).toContain('<p>More</p>')
    expect(html).not.toMatch(/script|elsewhere/)
    expect(await reads(info.id, 1)).toMatchObject({ ok: true, version: { design: { html } } })
  })

  test('without a place that has to be there it is a draft for ever, and so is one whose emails would be too large', async () => {
    const { info } = await s.create('own')
    const { draft } = await s.save(info.id, own(OWN.replace(' {{no}}', '')))
    expect(draft!.checked).toMatchObject({ problems: [{ place: 'no', why: 'missing' }], isReady: false })
    const use = async () => s.refused(s.call(await s.r.fresh(s.A.admin), 'POST', `/${info.id}/draft/use`, { revision: (await s.get(info.id)).revision }))
    expect(await use()).toEqual([409, 'conflict', 'not_ready'])
    const large = own(`{{logo}}${OWN}<p>${'More words about us. '.repeat(900)}</p>`, { logo: { ...LOGO, data: `iVBORw0KGgo${'A'.repeat(62_000 - 11)}` } })
    const after = await s.save(info.id, large)
    expect(after.draft!.checked).toMatchObject({ problems: [], isReady: false })
    expect(after.draft!.checked.bytes).toBeGreaterThan(100_000)
    expect(await use()).toEqual([409, 'conflict', 'not_ready'])
    expect(await s.get(info.id)).toMatchObject({ used: null, versions: [], draft: { title: 'For own' } })
  })

  test('what is no design is refused with its place', async () => {
    const { info, revision } = await s.create('own')
    const save = (design: unknown) => s.refused(s.call(s.A.admin, 'PUT', `/${info.id}/draft`, { revision, title: 'Own', design }))
    expect(await save({ ...GREEN, colours: { header: 'red', button: '#166534' } })).toEqual([400, 'validation_failed', 'design.colours.header'])
    expect(await save({ ...GREEN, texts: {} })).toEqual([400, 'validation_failed', 'design.texts'])
    expect(await save({ ...GREEN, logo: { ...LOGO, type: 'image/svg+xml' } })).toEqual([400, 'validation_failed', 'design.logo.type'])
    expect(await save({ ...GREEN, front: 'http://ask.acme.test/' })).toEqual([400, 'validation_failed', 'design.front'])
    expect(await save({ ...GREEN, more: 1 })).toEqual([400, 'validation_failed', 'design'])
    expect(await s.refused(s.call(s.A.admin, 'PUT', `/${info.id}/draft`, { revision, title: 'x'.repeat(L.title + 1), design: GREEN }))).toEqual([400, 'validation_failed', 'body.title'])
    expect((await s.get(info.id)).revision).toBe(revision)
  })

  test('a name with 200 signs, umlauts, emoji, letters from right to left and <b> stays as it was typed', async () => {
    const header = `<b>Größe & Söhne</b> 🚚 ${'اختبار '.repeat(24)}`.slice(0, 200).trimEnd()
    const { info } = await s.create('own')
    const design = { ...GREEN, texts: { en: { header, footer: 'One\nTwo' } } }
    const used = (await s.save(info.id, design), await s.step(info.id, 'draft/use'))
    expect(used.used!.design).toEqual(design)
    expect(await reads(info.id, 1)).toMatchObject({ ok: true, version: { design } })
  })
})

describe('steps', () => {
  test('two people change the same: the second one is told, and nothing is overwritten', async () => {
    const { info, revision } = await s.create('suppliers')
    const change = (who: typeof s.A.admin, title: string) => s.call(who, 'PUT', `/${info.id}/draft`, { revision, title, design: GREEN })
    const [one, two] = await Promise.all([change(s.A.admin, 'By Adam'), change(s.A.bea, 'By Bea')])
    expect([one.status, two.status].toSorted()).toEqual([200, 409])
    expect((one.status === 409 ? one : two).body.error.details).toEqual({ reason: 'changed' })
    expect((await s.get(info.id)).info.title).toBe(one.status === 200 ? 'By Adam' : 'By Bea')
    for (const [step, body] of [['draft/discard', {}], ['draft/back', { to: 1 }], ['withdraw', {}]] as const) expect(await s.refused(s.call(one.status === 409 ? s.A.admin : s.A.bea, 'POST', `/${info.id}/${step}`, { revision, ...body }))).toEqual([409, 'conflict', 'changed'])
  })

  test('an installation that sends no email says so, before anything is made (CTL-10)', async () => {
    const { info, revision } = await s.used('suppliers', own(OWN))
    setClosed(['mail'])
    try {
      expect(await s.refused(s.call(s.A.admin, 'POST', `/${info.id}/draft/test`, { revision, language: 'en' }))).toEqual([409, 'conflict', 'no_mail'])
    } finally {
      setClosed([])
    }
    expect(s.provider.messages).toHaveLength(0)
    expect((await s.audits(info.id)).map(({ action }) => action)).not.toContain('studio.mail_design.tested')
  })

  test('a second press of each button changes nothing and is no mistake', async () => {
    const { info, revision } = await s.create('suppliers')
    const twice = async (method: string, rest: string, body: object, who = s.A.admin) => {
      const answers = await Promise.all([1, 2].map(() => s.call(who, method, `/${info.id}/${rest}`, body)))
      expect(answers.map(({ status, text }) => [status, status === 200 ? '' : text])).toEqual([[200, ''], [200, '']])
      expect(answers[0]!.body).toEqual(answers[1]!.body)
      return StudioMailDesign.parse(answers[0]!.body)
    }
    expect((await twice('PUT', 'draft', { revision, title: 'Two', design: GREEN })).revision).toBe(2)
    const adam = await s.r.fresh(s.A.admin)
    expect(await twice('POST', 'draft/use', { revision: 2 }, adam)).toMatchObject({ revision: 3, versions: [{ number: 1 }], next: 2 })
    expect((await twice('PUT', 'draft', { revision: 3, title: 'Three', design: GREEN })).revision).toBe(4)
    expect(await twice('POST', 'draft/discard', { revision: 4 })).toMatchObject({ revision: 5, draft: null, info: { title: 'Two' } })
    expect(await twice('POST', 'draft/back', { revision: 5, to: 1 })).toMatchObject({ revision: 6, draft: { backTo: 1, title: 'Two' } })
    expect((await s.audits(info.id)).map(({ action }) => action.split('.').at(-1))).toEqual(['created', 'saved', 'taken', 'signed', 'saved', 'discarded', 'saved'])
  })

  test('going back is a new version with the old content, and the last 50 versions are kept', async () => {
    const { info } = await s.used('suppliers')
    await s.save(info.id, { ...GREEN, colours: { header: '#000000', button: '#000000' } })
    await s.step(info.id, 'draft/use')
    const back = await s.step(info.id, 'draft/back', { to: 1 })
    expect(back).toMatchObject({ used: { number: 2 }, draft: { backTo: 1, design: GREEN } })
    const third = await s.step(info.id, 'draft/use')
    expect(third).toMatchObject({ used: { number: 3, design: GREEN }, versions: [{ number: 3 }, { number: 2 }, { number: 1 }] })
    expect((await s.read(z.object({ version: z.object({ number: z.number() }), design: z.unknown() }), s.call(s.A.viewer, 'GET', `/${info.id}/versions/2`))).design).toMatchObject({ colours: { header: '#000000' } })
    await s.r.m.w.t.admin`
      insert into studio_mail_design_versions (org_id, design_id, number, revision, title, design, file, taken_at, signed_at, signed_with, digest)
      select org_id, design_id, i, 1, title, design, file, taken_at, signed_at, signed_with, digest from studio_mail_design_versions, generate_series(4, ${L.versions}) i where design_id = ${info.id} and number = 3`
    await s.save(info.id, { ...GREEN, colours: { header: '#111111', button: '#111111' } })
    const last = await s.step(info.id, 'draft/use')
    expect([last.versions.length, last.versions[0]!.number, last.versions.at(-1)!.number]).toEqual([L.versions, L.versions + 1, 2])
    expect(await s.refused(s.call(s.A.viewer, 'GET', `/${info.id}/versions/1`))).toEqual([404, 'not_found', null])
  })

  test('there is nothing to throw away before the first version, and nothing to take into use without a change', async () => {
    const { info } = await s.create('suppliers')
    expect(await s.refused(s.call(s.A.admin, 'POST', `/${info.id}/draft/discard`, { revision: 1 }))).toEqual([409, 'conflict', 'no_draft'])
    const { revision } = await s.step(info.id, 'draft/use')
    expect(await s.refused(s.call(await s.r.fresh(s.A.bea), 'POST', `/${info.id}/draft/use`, { revision }))).toEqual([409, 'conflict', 'no_draft'])
    expect(await s.refused(s.call(await s.r.fresh(s.A.admin), 'POST', `/${info.id}/withdraw`, { revision }))).toEqual([409, 'conflict', 'not_waiting'])
    expect(await s.refused(s.call(s.A.admin, 'GET', `/${info.id}/statement`))).toEqual([404, 'not_found', null])
  })

  test('a name is there once, another design can begin with the content of one, and a deleted one gives its name free', async () => {
    const first = await s.used('suppliers')
    expect(await s.refused(s.call(s.A.admin, 'POST', '', { name: 'suppliers', title: 'Other' }))).toEqual([409, 'conflict', 'name_taken'])
    for (const name of ['Suppliers', '../a', '1a', '', 'a'.repeat(65)]) expect((await s.refused(s.call(s.A.admin, 'POST', '', { name, title: 'Other' })))[0]).toBe(400)
    expect(await s.create('customers', { from: first.info.id })).toMatchObject({ draft: { design: GREEN }, used: null })
    expect(await s.refused(s.call(s.A.admin, 'POST', '', { name: 'more', title: 'More', from: Bun.randomUUIDv7() }))).toEqual([404, 'not_found', null])
    expect((await s.call(s.A.admin, 'DELETE', `/${first.info.id}`)).status).toBe(204)
    expect(await s.refused(s.call(s.A.admin, 'DELETE', `/${first.info.id}`))).toEqual([404, 'not_found', null])
    expect((await s.file(first.info.id, 1)).status).toBe(404)
    expect((await s.create('suppliers')).next).toBe(1)
    expect((await s.list()).designs.map(({ name }) => name)).toEqual(['suppliers', 'customers'])
  })
})

describe('a key that stays with the customer', () => {
  test('the version waits for its signature, can be taken back, and is in use once the signature fits', async () => {
    const mine = await generateKeys()
    const signer = await keySigner(mine.private_key)
    if (!signer.ok) throw new Error(signer.message)
    const olivia = await s.r.fresh(s.A.owner)
    const setKey = async (body: object) => StudioSigning.parse((await s.r.signing(olivia, 'POST', '/key', { ...body, instead: (await s.r.key()).key!.id })).body)
    await setKey({ name: 'In our safe', heldBy: 'customer', publicKey: mine.public_key })
    const { info } = await s.create('suppliers')
    const waits = await s.step(info.id, 'draft/use')
    expect(waits).toMatchObject({ used: null, draft: null, info: { waiting: 1, number: null }, versions: [{ number: 1, signed: null }], key: { heldBy: 'customer' } })
    expect((await s.file(info.id, 1)).status).toBe(404)
    expect(await s.refused(s.call(s.A.admin, 'PUT', `/${info.id}/draft`, { revision: waits.revision, title: 'x', design: GREEN }))).toEqual([409, 'conflict', 'is_waiting'])
    // back to a draft, and once more
    expect(await s.step(info.id, 'withdraw')).toMatchObject({ draft: { title: 'For suppliers' }, versions: [], next: 1 })
    await s.step(info.id, 'draft/use')
    const statement = await s.read(StudioMailDesignStatement, s.call(s.A.admin, 'GET', `/${info.id}/statement`))
    const adam = await s.r.fresh(s.A.admin)
    const sign = (body: object) => s.call(adam, 'POST', `/${info.id}/sign`, { revision: statement.revision, keyId: statement.keyId, ...body })
    expect(await s.refused(sign({}))).toEqual([409, 'conflict', 'signature'])
    expect(await s.refused(sign({ signature: Buffer.from(new Uint8Array(64)).toString('base64') }))).toEqual([409, 'conflict', 'signature'])
    expect(await s.refused(sign({ keyId: Bun.randomUUIDv7(), signature: 'AA==' }))).toEqual([409, 'conflict', 'key_changed'])
    const signature = Buffer.from(await signer.signer.sign(new Uint8Array(Buffer.from(statement.toSign, 'base64')))).toString('base64')
    expect(await s.read(StudioMailDesign, sign({ signature }))).toMatchObject({ used: { number: 1 }, info: { waiting: null }, versions: [{ signed: { key: 'In our safe' } }] })
    // a second press
    expect((await sign({ signature })).status).toBe(200)
    expect(await reads(info.id, 1)).toMatchObject({ ok: true })
    // the next tests sign in Studio again
    await setKey({ name: 'In Studio', heldBy: 'studio' })
  })
})

describe('a test to oneself', () => {
  test('goes to the address of the person alone, with the logo inside, in both languages, and its buttons lead back to the design', async () => {
    const { info } = await s.create('suppliers')
    await s.save(info.id, GREEN)
    const send = async (language: string, who = s.A.admin) => s.call(who, 'POST', `/${info.id}/draft/test`, { revision: (await s.get(info.id)).revision, language })
    expect(await s.read(StudioMailDesignTested, send('en'))).toEqual({ to: s.A.admin.email })
    expect((await send('de')).status).toBe(200)
    const [en, de] = s.provider.messages
    expect([en!.to, de!.to]).toEqual([s.A.admin.email, s.A.admin.email])
    expect(en!.subject).toBe('[Test] Is this price right?')
    expect(de!.subject).toBe('[Test] Stimmt dieser Preis?')
    expect(en!.pictures).toEqual([{ cid: expect.stringMatching(/^logo\./), type: 'image/png', data: LOGO.data }])
    expect(en!.html).toContain(`cid:${en!.pictures![0]!.cid}`)
    expect(en!.html).toContain('Acme Ltd, Example Street 1')
    expect(de!.html).toContain('Acme GmbH, Musterstraße 1')
    expect(en!.html).toContain(`/studio/mail-designs/${info.id}`)
    expect(en!.text).toContain(`/studio/mail-designs/${info.id}`)
    expect(en!.html).not.toContain('not-a-real-link')
    expect((await s.audits(info.id)).map(({ action }) => action)).toContain('studio.mail_design.tested')
  })

  test('without a draft the version in use goes out, and a mail server that is away is said', async () => {
    const { info, revision } = await s.used('suppliers', own(OWN))
    s.provider.failWith(() => new EmailTransientError('SMTP 451: later'))
    expect(await s.refused(s.call(s.A.admin, 'POST', `/${info.id}/draft/test`, { revision, language: 'en' }))).toEqual([503, 'unavailable', null])
    expect((await s.call(s.A.admin, 'POST', `/${info.id}/draft/test`, { revision, language: 'en' })).status).toBe(200)
    expect(s.provider.messages).toHaveLength(1)
    expect(await s.refused(s.call(s.A.admin, 'POST', `/${info.id}/draft/test`, { revision: revision - 1, language: 'en' }))).toEqual([409, 'conflict', 'changed'])
  })
})

describe('a page in front of ours', () => {
  const allow = async (address: string, reason = 'Our own page.', who = s.A.owner) => s.call(await s.r.fresh(who), 'POST', '/mail-design-fronts', { address, reason })
  test('is allowed with a reason, only then can a design lead there, and it stays on the list while one does', async () => {
    const { info } = await s.create('suppliers')
    await s.save(info.id, { ...GREEN, front: FRONT })
    const use = async () => s.call(await s.r.fresh(s.A.admin), 'POST', `/${info.id}/draft/use`, { revision: (await s.get(info.id)).revision })
    expect(await s.refused(use())).toEqual([409, 'conflict', 'front_not_allowed'])
    expect((await s.read(StudioMailDesignList, allow(FRONT))).fronts).toMatchObject([{ address: FRONT, reason: 'Our own page.', added: { by: { id: s.A.owner.userId } }, usedBy: ['For suppliers'] }])
    expect((await use()).status).toBe(200)
    // somebody changes the draft to another page: the version in use still leads there
    await s.save(info.id, GREEN)
    const remove = () => s.call(s.A.admin, 'POST', '/mail-design-fronts/remove', { address: FRONT })
    expect(await s.refused(remove())).toEqual([409, 'conflict', 'front_in_use'])
    await use()
    expect((await s.read(StudioMailDesignList, remove())).fronts).toEqual([])
    expect((await remove()).status).toBe(200)
  })

  test('is refused when it is no address that can stand there, and when nobody says why', async () => {
    for (const address of ['http://ask.acme.test/', 'https://ask.acme.test/?a=1', 'https://ask.acme.test/#a', 'https://a:b@ask.acme.test/', 'https://localhost/', 'https://10.0.0.1/', 'javascript:alert(1)', 'ask.acme.test']) expect(await s.refused(allow(address))).toEqual([400, 'validation_failed', 'address'])
    expect((await s.refused(allow(FRONT, ' ')))[0]).toBe(400)
    expect((await s.list()).fronts).toEqual([])
  })
})

describe('who may do what', () => {
  test('everybody of the organisation reads, only Owners and Admins change, and nobody else hears that it exists', async () => {
    const { info, revision } = await s.used('suppliers')
    for (const who of [s.A.editor, s.A.viewer]) {
      expect(await s.list(who)).toMatchObject({ mayWrite: false, designs: [{ name: 'suppliers' }] })
      expect(await s.get(info.id, who)).toMatchObject({ mayWrite: false })
      const asked: Array<[string, string, object?]> = [
        ['POST', '', { name: 'mine', title: 'Mine' }], ['DELETE', `/${info.id}`], ['PUT', `/${info.id}/draft`, { revision, title: 'x', design: GREEN }], ['POST', `/${info.id}/draft/discard`, { revision }], ['POST', `/${info.id}/draft/back`, { revision, to: 1 }],
        ['POST', `/${info.id}/draft/test`, { revision, language: 'en' }], ['POST', `/${info.id}/draft/use`, { revision }], ['GET', `/${info.id}/statement`], ['POST', `/${info.id}/sign`, { revision, keyId: Bun.randomUUIDv7() }], ['POST', `/${info.id}/withdraw`, { revision }],
        ['POST', '/mail-design-fronts', { address: FRONT, reason: 'x' }], ['POST', '/mail-design-fronts/remove', { address: FRONT }],
      ]
      for (const [method, rest, body] of asked) expect([method, rest, (await s.call(who, method, rest, body)).status]).toEqual([method, rest, 403])
    }
    const grace = s.r.m.c.members.B.owner
    for (const rest of ['', `/${info.id}`, `/${info.id}/versions/1`, `/${info.id}/versions/1/file`]) expect((await s.call(grace, 'GET', rest)).status).toBe(404)
    // the id of A in the organisation of B
    for (const rest of [`/${info.id}`, `/${info.id}/versions/1`]) expect((await s.call(grace, 'GET', rest, undefined, s.r.m.c.orgB.id)).status).toBe(404)
    expect((await s.call(null, 'GET', '')).status).toBe(401)
    expect(await s.get(info.id)).toMatchObject({ revision, used: { number: 1 } })
  })

  test('taking into use, signing and allowing a page need a sign-in of the last minutes', async () => {
    const { info, revision } = await s.create('suppliers')
    s.r.m.w.clock.now += (L.recentMinutes + 1) * 60_000
    for (const [rest, body] of [[`/${info.id}/draft/use`, { revision }], [`/${info.id}/sign`, { revision, keyId: Bun.randomUUIDv7() }], ['/mail-design-fronts', { address: FRONT, reason: 'x' }]] as const) expect((await s.call(s.A.admin, 'POST', rest, body)).body.error.code).toBe('reauth_required')
  })

  test('with the switch off no route answers, and what was there is there again afterwards', async () => {
    const { info } = await s.used('suppliers')
    await s.flag(false)
    try {
      for (const [method, rest] of [['GET', ''], ['GET', `/${info.id}`], ['DELETE', `/${info.id}`]] as const) expect((await s.refused(s.call(s.A.owner, method, rest))).slice(0, 2)).toEqual([403, 'feature_disabled'])
    } finally {
      await s.flag(true)
    }
    expect((await s.get(info.id)).used!.number).toBe(1)
  })
})
