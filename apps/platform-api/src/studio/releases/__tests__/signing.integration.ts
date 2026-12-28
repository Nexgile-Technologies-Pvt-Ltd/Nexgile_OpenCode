/** The signature of a release (STU-8): the key in Studio or with the customer, the file at somebody who has only the public key, and taking back. Run by `bun run test:platform studio/releases/__tests__/signing`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, generateKeyPairSync, sign as signWithNode, type KeyObject } from 'node:crypto'
import { readPublicKey, unpackPackage, verifyRelease } from '@nexgile/agent-spec/release'
import { checkReport } from '@nexgile/agent-spec/test-report'
import { StudioProject, StudioRelease, StudioReleasePage, StudioReleaseStatement, StudioSigning, type StudioFileInput, type StudioReleaseNeed } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { unpackEncrypted } from '../../../notifications/email-data.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { purgeDeletedProjects } from '../../projects/jobs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { STUDIO_LINK_CHANNEL } from '../../runtimes/orders.ts'
import { RELEASES } from '../list.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DAY, HEAD, releasesWorld, textOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('signing')
  ;({ A } = r.m.c.members)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

let names = 0
const named = (): StudioFileInput[] => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: signed-${++names}`) } : file))
/** A release that waits for its signature. */
async function approved(id?: string): Promise<{ id: string; release: StudioRelease }> {
  const project = id ?? (await r.ready(named()))
  const release = await r.ask(project)
  return { id: project, release: await r.approve(project, release.id) }
}
const signs = (id: string, release: string, body: object, who = A.owner) => r.call(who, 'POST', id, `/releases/${release}/sign`, body)
const setKey = (body: object, who = A.owner) => r.signing(who, 'POST', '/key', body)
/** A Runtime that stands in no unit hears of every release; the ones of units are in studio/units/__tests__/things.integration.ts. */
const RUNTIME = crypto.randomUUID()
const listOf = () => r.m.inA((tx) => RELEASES.list(tx, RUNTIME))
const fileOf = (digest: string) => r.m.inA((tx) => RELEASES.file(tx, RUNTIME, digest))
const pemOf = (key: KeyObject): string => key.export({ type: 'spki', format: 'pem' }) as string

/** A key that the customer keeps, in the place of the one that signs now. */
async function customerKey(name: string): Promise<{ id: string; privateKey: KeyObject; publicKey: string }> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const answer = await setKey({ heldBy: 'customer', name, publicKey: pemOf(publicKey), instead: (await r.key()).key?.id ?? null })
  expect(answer.status).toBe(200)
  return { id: StudioSigning.parse(answer.body).key!.id, privateKey, publicKey: pemOf(publicKey) }
}

describe('with the key in Studio', () => {
  test('the file is right elsewhere, with nothing but the public key', async () => {
    const { key } = await r.haveKey()
    expect(key).toMatchObject({ name: 'Acme releases', heldBy: 'studio', createdBy: { id: A.owner.userId }, replacedAt: null })
    const { id, release } = await approved()
    const { files } = await r.files(id)
    const signed = await r.sign(id, release.id)
    const answer = await r.m.w.fetch(`http://localhost:8080/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/releases/${release.id}/file`, { headers: { cookie: A.viewer.cookie } })
    expect(answer.headers.get('content-disposition')).toStartWith(`attachment; filename="${release.package}-1.0.0.release.tar.gz"`)
    const archive = new Uint8Array(await answer.arrayBuffer())
    expect([createHash('sha256').update(archive).digest('hex'), archive.length]).toEqual([signed.published!.file.digest, signed.published!.file.bytes])

    const trust = [{ name: 'Acme', public_key: key!.publicKey, state: 'active' as const }]
    const read = await verifyRelease(archive, { keys: trust, now: new Date(r.m.w.clock.now) })
    if (!read.ok) throw new Error(read.message)
    expect(read.statement).toMatchObject({ name: release.package, version: '1.0.0', digest: release.digest, released_by: `person:${A.admin.email}` })
    expect(read.signed_by).toEqual([{ key_id: key!.keyId, name: 'Acme' }])
    // every byte of the project is in it, and the report proves it there too
    const unpacked = unpackPackage(archive)
    expect(unpacked.ok && [...unpacked.files.keys()].sort()).toEqual([...files.keys()].sort())
    for (const [path, bytes] of files) expect(unpacked.ok && unpacked.files.get(path)).toEqual(bytes)
    expect(await checkReport({ report: read.report!, package: read.package.model, digest: read.statement.digest, models: { main: 'made-up' }, now: new Date(r.m.w.clock.now) })).toMatchObject({ ok: true })
    // somebody who trusts another key does not take it
    const other = generateKeyPairSync('ed25519')
    expect(await verifyRelease(archive, { keys: [{ name: 'Other', public_key: pemOf(other.publicKey), state: 'active' }] })).toMatchObject({ ok: false, reason: 'unknown_key' })
    // and nothing in the file can be changed
    expect(await verifyRelease(archive.with(archive.length >> 1, archive[archive.length >> 1]! ^ 1), { keys: trust })).toMatchObject({ ok: false })
  })

  test('the private key is in no answer, no log line, no audit row and no other column, and is stored encrypted', async () => {
    await r.haveKey()
    const { id, release } = await approved()
    await r.sign(id, release.id)
    await r.call(A.owner, 'GET', id, `/releases/${release.id}/statement`)
    const rows = await r.m.w.t.admin`select id, org_id, private_key_encrypted as sealed from studio_signing_keys where org_id = ${r.m.c.orgA.id} and private_key_encrypted is not null`
    const secrets: string[] = []
    for (const row of rows) {
      const plain = await r.m.inA((tx) => r.m.w.deps.keys.decryptForOrg(tx, { label: 'studio-signing-key', id: row.id }, unpackEncrypted(new Uint8Array(row.sealed))))
      const text = new TextDecoder().decode(plain)
      expect(text).toStartWith('-----BEGIN PRIVATE KEY-----')
      const line = text.split('\n')[1]!
      // the file is 48 bytes long, and its last 32 are the secret: in the form of the file, as bytes, and in the two other usual forms
      const secret = Buffer.from(line, 'base64').subarray(-32)
      secrets.push(line, secret.toString('hex'), secret.toString('base64').replace(/=+$/, ''), secret.toString('base64url'))
      expect(Buffer.from(row.sealed).includes(secret)).toBe(false)
      // with the label of another row or of another use it opens nothing
      await expect(r.m.inA((tx) => r.m.w.deps.keys.decryptForOrg(tx, { label: 'studio-signing-key', id: Bun.randomUUIDv7() }, unpackEncrypted(new Uint8Array(row.sealed))))).rejects.toThrow()
    }
    expect(secrets.length).toBeGreaterThan(0)
    const logs = r.m.w.logs().map((line) => JSON.stringify(line)).join('\n')
    const answers = (await Promise.all([r.signing(A.owner, 'GET'), r.call(A.owner, 'GET', id, '/release'), r.call(A.owner, 'GET', id, '/releases'), r.call(A.owner, 'GET', id, `/releases/${release.id}`)])).map(({ text }) => text).join('\n')
    const tables = await r.m.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`
    const found: string[] = []
    for (const { name } of tables) {
      const [{ text }] = await r.m.w.t.admin.unsafe(`select coalesce(string_agg(t::text, ' '), '') as text from "${name}" t`)
      if (secrets.some((secret) => text.includes(secret)) || text.includes('PRIVATE KEY')) found.push(name)
    }
    expect(found).toEqual([])
    for (const secret of [...secrets, 'PRIVATE KEY']) expect([logs.includes(secret), answers.includes(secret)]).toEqual([false, false])
    // the archive neither
    const archive = Buffer.from(await r.file(id, release.id))
    const unpacked = unpackPackage(new Uint8Array(archive))
    expect(unpacked.ok && [...unpacked.files.values(), unpacked.release!.statement].some((bytes) => secrets.some((secret) => Buffer.from(bytes).includes(secret)))).toBe(false)
  })

  test('nobody signs without a key, and signing needs a sign-in of the last 15 minutes', async () => {
    const { B } = r.m.c.members
    expect(StudioSigning.parse((await r.m.w.call(B.owner, 'GET', `/api/v1/orgs/${r.m.c.orgB.id}/studio/signing`)).body)).toEqual({ key: null, older: [], reportDays: null, mayChange: true })
    const { key } = await r.haveKey()
    const { id, release } = await approved()
    expect(await r.refused(signs(id, release.id, { keyId: key!.id }, A.editor))).toMatchObject({ status: 403 })
    r.m.w.clock.now += 16 * 60_000
    for (const late of [signs(id, release.id, { keyId: key!.id }), setKey({ heldBy: 'studio', name: 'Late', instead: key!.id })]) expect(await r.refused(late)).toMatchObject({ status: 401, code: 'reauth_required' })
    A.owner = await r.fresh(A.owner)
    A.admin = await r.fresh(A.admin)
    expect((await signs(id, release.id, { keyId: key!.id })).status).toBe(200)
  })
})

describe('a new key', () => {
  test('between the review and the signature: the person hears of it, and signs with the new one', async () => {
    const { key: old } = await r.haveKey()
    const { id, release } = await approved()
    const made = await setKey({ heldBy: 'studio', name: 'Acme 2027', instead: old!.id }, A.admin)
    const now = StudioSigning.parse(made.body)
    expect([now.key!.name, now.older[0]]).toEqual(['Acme 2027', { ...old!, replacedAt: expect.any(String) }])
    expect(await r.conflict(signs(id, release.id, { keyId: old!.id }))).toMatchObject({ reason: 'key_changed', message: expect.stringContaining('"Acme 2027"') })
    const signed = StudioRelease.parse((await signs(id, release.id, { keyId: now.key!.id })).body)
    expect(signed.published!.key).toBe('Acme 2027')
    const archive = await r.file(id, release.id)
    expect(await verifyRelease(archive, { keys: [{ name: 'New', public_key: now.key!.publicKey, state: 'active' }] })).toMatchObject({ ok: true })
    expect(await verifyRelease(archive, { keys: [{ name: 'Old', public_key: old!.publicKey, state: 'active' }] })).toMatchObject({ ok: false, reason: 'unknown_key' })
    // two people at once: the second one did not see the key of the first
    const both = await Promise.all([A.owner, A.admin].map((who) => setKey({ heldBy: 'studio', name: 'Acme 2028', instead: now.key!.id }, who)))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(await r.refused(setKey({ heldBy: 'studio', name: 'Mine', instead: null }, A.editor))).toMatchObject({ status: 403 })
    expect((await r.key(A.editor)).mayChange).toBe(false)
  })

  test('the same press again, after its answer got lost, makes no second one', async () => {
    const { key: old } = await r.haveKey()
    const press = { 'Idempotency-Key': crypto.randomUUID() }
    const body = { heldBy: 'studio', name: 'Acme, after a lost answer', instead: old!.id }
    const set = () => r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/signing/key`, body, press)
    const [first, again] = [await set(), await set()]
    expect([first.status, again.status, again.body]).toEqual([200, 200, first.body])
    const { key, older } = await r.key()
    expect([key!.name, older[0]!.id]).toEqual([body.name, old!.id])
  })
})

describe('with a key that stays with the customer', () => {
  test('Studio gives out what has to be signed, and takes the signature back', async () => {
    const { id, release } = await approved()
    const mine = await customerKey('Safe of Acme')
    const shown = StudioReleaseStatement.parse((await r.call(A.owner, 'GET', id, `/releases/${release.id}/statement`)).body)
    expect(shown).toMatchObject({ keyId: mine.id, key: 'Safe of Acme' })
    expect(JSON.parse(shown.statement)).toMatchObject({ name: release.package, version: '1.0.0', digest: release.digest })
    const bytes = Buffer.from(shown.toSign, 'base64')
    expect(bytes.toString()).toStartWith('DSSEv1 ')
    expect(await r.refused(r.call(A.editor, 'GET', id, `/releases/${release.id}/statement`))).toMatchObject({ status: 403 })
    const right = signWithNode(null, bytes, mine.privateKey).toString('base64')
    expect(await r.conflict(signs(id, release.id, { keyId: mine.id }))).toMatchObject({ reason: 'signature', message: expect.stringContaining('is not in Studio') })
    // of another key, of the hash of the bytes, and of nothing
    const other = generateKeyPairSync('ed25519').privateKey
    for (const wrong of [signWithNode(null, bytes, other), signWithNode(null, createHash('sha256').update(bytes).digest(), mine.privateKey), Buffer.alloc(64), Buffer.from('short')]) {
      expect(await r.conflict(signs(id, release.id, { keyId: mine.id, signature: wrong.toString('base64') }))).toMatchObject({ reason: 'signature', message: expect.stringContaining('does not fit') })
    }
    expect(await r.conflict(signs(id, release.id, { keyId: mine.id, signature: 'x' }))).toMatchObject({ reason: 'signature' })
    expect((await signs(id, release.id, { keyId: mine.id, signature: 'no base64' })).status).toBe(400)
    expect((await r.get(id, release.id)).release.state).toBe('approved')
    expect((await signs(id, release.id, { keyId: mine.id, signature: right })).body).toMatchObject({ state: 'published', published: { key: 'Safe of Acme' } })
    expect(await verifyRelease(await r.file(id, release.id), { keys: [{ name: 'Safe', public_key: mine.publicKey, state: 'active' }] })).toMatchObject({ ok: true })
    const [row] = await r.m.w.t.admin`select private_key_encrypted as sealed from studio_signing_keys where id = ${mine.id}`
    expect(row.sealed).toBeNull()
  })

  test('what is no public key is refused, above all a private one, and so is one that stands here already', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const instead = (await r.key()).key!.id
    const add = (text: string) => setKey({ heldBy: 'customer', name: 'Mine', publicKey: text, instead })
    const secret = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    expect(await r.refused(add(secret))).toMatchObject({ status: 400, message: expect.stringContaining('This is a private key. Never give it to anybody'), details: { field: 'publicKey', reason: 'private_key' } })
    for (const text of ['hello', pemOf(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey), pemOf(generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey)]) {
      expect(await r.refused(add(text))).toMatchObject({ status: 400, message: expect.stringContaining('This is no public Ed25519 key'), details: { field: 'publicKey', reason: 'not_a_key' } })
    }
    expect((await add(pemOf(publicKey).split('\n')[1]!)).status).toBe(200)
    const { key } = await r.key()
    // the form of the file, whatever was typed
    expect([key!.publicKey, key!.keyId]).toEqual([pemOf(publicKey), (await readPublicKey(pemOf(publicKey)))!.id])
    expect(await r.refused(setKey({ heldBy: 'customer', name: 'Again', publicKey: pemOf(publicKey), instead: key!.id }))).toMatchObject({ status: 400, message: expect.stringContaining('stands here already'), details: { reason: 'known_key' } })
    // Studio gives out nothing to sign when it signs itself
    await setKey({ heldBy: 'studio', name: 'Acme again', instead: key!.id })
    const { id, release } = await approved()
    expect(await r.conflict(r.call(A.owner, 'GET', id, `/releases/${release.id}/statement`))).toMatchObject({ reason: 'no_key' })
  })
})

describe('what the connected Runtimes hear', () => {
  test('a new release, and that one was taken back, each at once', async () => {
    await r.haveKey()
    const runtimes = `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes`
    const made = (await r.m.w.call(A.owner, 'POST', runtimes, { name: 'Finance' })).body
    const runtime = new MadeUpRuntime(r.m.w, r.m.w.clock)
    expect((await runtime.pair(made.pairing.code)).status).toBe(200)
    // a question of a Runtime looks by itself every two seconds, so what is asked here is whether it is woken
    let woken: string[] = []
    const { unlisten } = await r.m.w.t.db.listen(STUDIO_LINK_CHANNEL, (runtimeId) => void woken.push(runtimeId))
    let known = (await runtime.news()).releases?.digest ?? null
    /** The release in the list that the Runtime gets for the question that is open while somebody does this. */
    const heard = async (step: () => Promise<unknown>) => {
      const open = runtime.news({ releases: known, wait: true })
      woken = []
      await step()
      const { digest: next, releases } = (await open).releases!
      expect(woken).toContain(runtime.id)
      known = next
      return releases.find(({ digest }) => digest === release.digest)
    }
    const { id, release } = await approved()
    let signed!: StudioRelease
    const listed = await heard(async () => (signed = await r.sign(id, release.id)))
    expect(listed).toEqual({ package: release.package, version: '1.0.0', digest: release.digest, file: signed.published!.file, state: 'published' })

    let back!: StudioRelease
    expect((await heard(async () => (back = StudioRelease.parse((await r.call(A.admin, 'POST', id, `/releases/${release.id}/take-back`, { words: 'It books twice.' })).body))))!.state).toBe('taken_back')
    expect(back).toMatchObject({ state: 'taken_back', takenBack: { by: { id: A.admin.userId }, words: 'It books twice.' }, published: { key: expect.any(String) } })
    await unlisten()
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${release.id}/take-back`, { words: 'Again.' }))).toMatchObject({ reason: 'not_open', message: expect.stringContaining('has taken this release back already') })
    expect(await r.refused(r.call(A.editor, 'POST', id, `/releases/${release.id}/take-back`, { words: 'No.' }))).toMatchObject({ status: 403 })
    // whoever looks into it needs the file
    expect((await r.file(id, release.id)).length).toBe(signed.published!.file.bytes)
    // the number stays taken, and what was taken back is nothing to compare with
    expect(await r.page(id)).toMatchObject({ before: null, needs: expect.arrayContaining([expect.objectContaining({ code: 'number', problem: 'taken' })]) })
  })

  test('of the same files released for tests and then for the real work: the real one', async () => {
    await r.haveKey()
    const id = await r.ready(named())
    const forTests = await r.ask(id, { forTests: true }, A.owner)
    await r.sign(id, forTests.id)
    const bytes = await r.file(id, forTests.id)
    const { key } = await r.key()
    const keys = [{ name: 'Acme', public_key: key!.publicKey, state: 'active' as const }]
    // a real area refuses it, and one for tests takes it
    expect(await verifyRelease(bytes, { keys })).toMatchObject({ ok: false, reason: 'test_report_missing' })
    expect(await verifyRelease(bytes, { keys, test_report: 'optional' })).toMatchObject({ ok: true })
    const { release } = await approved(id)
    const signed = await r.sign(id, release.id)
    expect(release.digest).toBe(forTests.digest)
    expect((await listOf()).filter(({ digest }) => digest === release.digest)).toEqual([expect.objectContaining({ file: signed.published!.file, state: 'published' })])
    expect(await fileOf(release.digest)).toEqual(await r.file(id, release.id))
    expect(await fileOf('f'.repeat(64))).toBeNull()
  })
})

test('a project with a published release stays, and what was taken back leaves its mark when the project is gone for good', async () => {
  await r.haveKey()
  const { id, release } = await approved()
  await r.sign(id, release.id)
  const project = `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`
  expect(await r.refused(r.m.w.call(A.owner, 'DELETE', project))).toMatchObject({ status: 409, message: expect.stringContaining('Take back its releases first'), details: { reason: 'has_releases' } })
  await r.call(A.owner, 'POST', id, `/releases/${release.id}/take-back`, { words: 'Nobody uses it.' })
  await r.number(id, '1.1.0')
  await r.addReport(id)
  await r.ask(id)
  expect((await r.m.w.call(A.owner, 'DELETE', project)).status).toBeLessThan(300)
  expect((await r.call(A.owner, 'GET', id, '/release')).status).toBe(404)
  await purgeDeletedProjects(r.m.w.t.db, r.m.w.clock.now + 31 * DAY)
  const rows = await r.m.w.t.admin`select r.state, r.project_id, f.release_id from studio_releases r left join studio_release_files f on f.release_id = r.id where r.package = ${release.package}`
  expect(rows.map((row: object) => ({ ...row }))).toEqual([{ state: 'taken_back', project_id: null, release_id: null }])
  expect((await listOf()).find(({ digest }) => digest === release.digest)).toMatchObject({ state: 'taken_back' })
  expect(await fileOf(release.digest)).toBeNull()
  // nobody gives the number to other files, and the page still says that it came from another project
  const head = textOf(new Map((await r.files(await r.m.project(named()))).files), HEAD)
  const next = await r.m.project(REFUND.map((file) => (file.path === HEAD ? { ...file, content: head.replace(/^name: .*$/m, `name: ${release.package}`) } : file)))
  expect((await r.page(next)).needs.find(({ code }) => code === 'number')).toMatchObject({ problem: 'taken', elsewhere: { version: '1.0.0', project: null } })
})

test('two projects release one package name: each page says that what Runtimes have came from the other project, and nobody is stopped', async () => {
  await r.haveKey()
  const files = (version: string): StudioFileInput[] => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', 'name: two-projects').replace('"1.0.0"', `"${version}"`) } : file))
  const elsewhereOf = (needs: readonly StudioReleaseNeed[]) => needs.map((need) => need.code === 'number' ? need.elsewhere : undefined).find((one) => one !== undefined)
  const both = async (id: string) => {
    const page = await r.page(id)
    return [elsewhereOf(page.needs), elsewhereOf(page.needsForTests)]
  }
  const titled = async (id: string, title: string) => expect((await r.m.w.call(A.editor, 'PATCH', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`, { title })).status).toBe(200)
  const [first, second] = [await r.ready(files('1.0.0')), await r.ready(files('2.0.0'))]
  await titled(first, 'Refunds <b>of</b> 2026')
  await titled(second, 'Refunds, again')
  // a request takes no place yet, and neither does an approval
  const one = await r.ask(first)
  expect(await both(second)).toEqual([null, null])
  await r.approve(first, one.id)
  expect(await both(second)).toEqual([null, null])
  await r.sign(first, one.id)
  const fromFirst = { version: '1.0.0', project: 'Refunds <b>of</b> 2026' }
  expect(await both(first)).toEqual([null, null])
  expect(await both(second)).toEqual([fromFirst, fromFirst])

  // another organisation with the same name hears nothing of it
  const theirs = `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects`
  const other = StudioProject.parse((await r.m.w.call(r.m.c.members.B.editor, 'POST', theirs, { title: 'Theirs', files: files('2.0.0') })).body)
  expect(elsewhereOf(StudioReleasePage.parse((await r.m.w.call(r.m.c.members.B.editor, 'GET', `${theirs}/${other.id}/release`)).body).needs)).toBeNull()

  // the second person reads it on the page of the release, and so does whoever signs
  const asked = await r.ask(second)
  expect((await r.get(second, asked.id)).before).toBeNull()
  expect(elsewhereOf((await r.get(second, asked.id)).needs)).toEqual(fromFirst)
  await r.approve(second, asked.id)
  expect(elsewhereOf((await r.get(second, asked.id, A.owner)).needs)).toEqual(fromFirst)
  r.m.w.clock.now += 1_000
  expect(await r.sign(second, asked.id)).toMatchObject({ state: 'published' })

  // now it is the other way round
  const fromSecond = { version: '2.0.0', project: 'Refunds, again' }
  expect(await both(second)).toEqual([null, null])
  expect(await both(first)).toEqual([fromSecond, fromSecond])
  // what was taken back gives the place back to the one that is still published
  expect((await r.call(A.owner, 'POST', second, `/releases/${asked.id}/take-back`, { words: 'Wrong limit.' })).status).toBe(200)
  expect(await both(second)).toEqual([fromFirst, fromFirst])
  expect(await both(first)).toEqual([null, null])
  // a deleted project has no title any more, also while somebody can still bring it back
  expect((await r.call(A.owner, 'POST', first, `/releases/${one.id}/take-back`, { words: 'Nobody uses it.' })).status).toBe(200)
  expect(await both(first)).toEqual([fromSecond, fromSecond])
  expect((await r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${second}`)).status).toBeLessThan(300)
  expect(await both(first)).toEqual([{ version: '2.0.0', project: null }, { version: '2.0.0', project: null }])
})
