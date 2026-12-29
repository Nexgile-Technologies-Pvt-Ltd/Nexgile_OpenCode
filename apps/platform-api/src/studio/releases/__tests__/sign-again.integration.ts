/** The same files are signed once more, with the report of newer tests (#2097, docs/agents/studio-releases.md#sign-the-same-files-again). Run by `bun run test:platform studio/releases/__tests__/sign-again`. */
import { generateKeyPairSync, sign } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unpackPackage, verifyRelease } from '@nexgile/agent-spec/release'
import { checkReport } from '@nexgile/agent-spec/test-report'
import { StudioRelease, StudioReleaseStatement, StudioSigning, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { FlagService } from '../../../flags/flags.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { RELEASES } from '../list.ts'
import { HEAD, releasesWorld, type ReleasesWorld, type ReportOptions } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('sign-again')
  ;({ A } = r.m.c.members)
  await r.haveKey()
})
// approving and signing need a sign-in of the last 15 minutes, and the clock goes on here
beforeEach(async () => {
  for (const who of ['owner', 'admin'] as const) A[who] = await r.fresh(A[who])
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

let names = 0
const named = (): StudioFileInput[] => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: again-${++names}`) } : file))
const MINUTE = 60_000
const RUNTIME = crypto.randomUUID()
const listOf = async (digest: string) => (await r.m.inA((tx) => RELEASES.list(tx, RUNTIME))).filter((one) => one.digest === digest)
const signs = (id: string, release: string, who = A.owner) => r.key(who).then(({ key }) => r.call(who, 'POST', id, `/releases/${release}/sign`, { keyId: key!.id }))
const asks = (id: string, release: string, report: string, who = A.editor, more: object = {}) => r.call(who, 'POST', id, `/releases/${release}/again`, { words: 'Another model plays "main".', report, ...more })
const made = async (asked: ReturnType<typeof asks>): Promise<StudioRelease> => {
  const answer = await asked
  expect([answer.status, answer.text.slice(0, 900)]).toEqual([201, expect.any(String)])
  return StudioRelease.parse(answer.body)
}
const states = async (id: string) => (await r.list(id)).releases.map(({ version, state }) => `${version} ${state}`)

/** A project whose version 1.0.0 is signed. */
async function released(id?: string): Promise<{ id: string; first: StudioRelease }> {
  const project = id ?? (await r.ready(named()))
  const asked = await r.ask(project)
  await r.approve(project, asked.id)
  return { id: project, first: await r.sign(project, asked.id) }
}
/** Tests of the newest version that ran a minute later than anything before, with another model. */
async function testsAgain(id: string, options: ReportOptions = {}) {
  r.m.w.clock.now += 2 * MINUTE
  return r.addReport(id, { at: new Date(r.m.w.clock.now - MINUTE), models: { main: 'made-up-2' }, ...options })
}

describe('another model plays a role, and its tests ran', () => {
  test('from the release to its new signature: the number and the files stay, the report and the signature are new, and Runtimes hear of one release', async () => {
    const { id, first } = await released()
    const before = await r.file(id, first.id)
    expect(await r.get(id, first.id)).not.toHaveProperty('again')
    expect((await r.page(id)).needs.find(({ code }) => code === 'number')).toMatchObject({ problem: 'taken', message: `${first.package} 1.0.0 is released already.` })
    expect(await listOf(first.digest)).toEqual([{ package: first.package, version: '1.0.0', digest: first.digest, file: first.published!.file, state: 'published' }])
    const mark = await r.m.inA((tx) => RELEASES.mark(tx, RUNTIME))

    const report = await testsAgain(id)
    // the page of the release says it, and so does the number that is taken
    expect((await r.get(id, first.id, A.editor)).again).toEqual({ report: { id: report.id, result: 'passed', testedAt: report.testedAt, models: [{ role: 'main', name: 'made-up-2', version: null }] }, open: null, mayAsk: true })
    expect((await r.get(id, first.id, A.viewer)).again).toMatchObject({ mayAsk: false })
    expect((await r.page(id)).needs.find(({ code }) => code === 'number')).toMatchObject({ ok: false, problem: 'taken', again: first.id })

    const asked = await made(asks(id, first.id, report.id))
    expect(asked).toMatchObject({ package: first.package, version: '1.0.0', digest: first.digest, projectVersion: first.projectVersion, state: 'asked', isOutdated: false, forTests: false, againOf: first.id, published: null })
    expect((await r.get(id, first.id, A.editor)).again).toMatchObject({ open: asked.id, mayAsk: false })
    expect((await r.page(id)).open).toEqual([asked])
    // nothing is different until it is signed
    expect((await listOf(first.digest))[0]!.file).toEqual(first.published!.file)

    const { needs, report: shown, mayNotReview } = await r.get(id, asked.id, A.admin)
    expect([needs.filter(({ ok }) => !ok), shown!.id, mayNotReview]).toEqual([[], report.id, null])
    r.m.w.clock.now += MINUTE
    const approved = await r.approve(id, asked.id)
    const signed = await r.sign(id, asked.id)
    expect(signed).toMatchObject({ id: asked.id, state: 'published', version: '1.0.0', digest: first.digest, againOf: first.id })
    expect(signed.published!.file.digest).not.toBe(first.published!.file.digest)
    expect(await states(id)).toEqual(['1.0.0 published', '1.0.0 replaced'])
    expect((await r.get(id, first.id)).release).toMatchObject({ state: 'replaced', replacedBy: signed.id, published: first.published })
    expect(await r.get(id, signed.id)).not.toHaveProperty('again')

    // one file, with the time that stands in its statement, and the list is another one
    const at = approved.reviewed!.at
    expect(await listOf(first.digest)).toEqual([{ package: first.package, version: '1.0.0', digest: first.digest, file: signed.published!.file, state: 'published', signedAt: at }])
    expect(await r.m.inA((tx) => RELEASES.mark(tx, RUNTIME))).not.toBe(mark)
    const archive = await r.file(id, signed.id)
    expect(await r.m.inA((tx) => RELEASES.file(tx, RUNTIME, first.digest))).toEqual(archive)
    const { key } = await r.key()
    const now = new Date(r.m.w.clock.now)
    const [old, read] = await Promise.all([before, archive].map((file) => verifyRelease(file, { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], now })))
    if (!read!.ok || !old!.ok) throw new Error('no signature')
    expect(read!.statement).toMatchObject({ digest: first.digest, version: '1.0.0', time: at })
    expect(Date.parse(read!.statement.time)).toBeGreaterThan(Date.parse(old!.statement.time))
    const [was, is] = [unpackPackage(before), unpackPackage(archive)]
    expect(is.ok && was.ok && [...is.files]).toEqual(was.ok && [...was.files])
    const check = (model: string) => checkReport({ report: read!.report!, package: read!.package.model, digest: first.digest, models: { main: model }, now })
    expect([(await check('made-up-2')).ok, (await check('made-up')).ok]).toEqual([true, false])

    const rows = await r.m.w.t.admin`select action, details from audit_events where org_id = ${r.m.c.orgA.id} and target_id = ${id} and action like 'studio.release.%' and details->>'againOf' is not null order by id`
    expect(rows.map(({ action, details }: { action: string; details: object }) => [action, details])).toEqual([
      ['studio.release.asked', expect.objectContaining({ releaseId: asked.id, againOf: first.id })], ['studio.release.published', expect.objectContaining({ releaseId: asked.id, againOf: first.id })],
    ])
  })

  test('a later version is there, and the project went on: the earlier one is signed again and does not become the newest', async () => {
    const { id, first } = await released()
    await testsAgain(id)
    const newer = await r.get(id, first.id, A.editor)
    await r.number(id, '1.1.0')
    await r.addReport(id)
    const { first: second } = await released(id)
    await r.number(id, '1.2.0-draft')
    const asked = await made(asks(id, first.id, newer.again!.report.id))
    expect(asked).toMatchObject({ version: '1.0.0', projectVersion: first.projectVersion, isOutdated: false })
    const signed = await r.approve(id, asked.id).then(() => r.sign(id, asked.id))
    expect(signed).toMatchObject({ state: 'published', version: '1.0.0', digest: first.digest })
    // what the project is compared with stays the later one, and the file is that of the old version
    expect((await r.page(id)).before).toMatchObject({ id: second.id, version: '1.1.0' })
    const unpacked = unpackPackage(await r.file(id, signed.id))
    expect(unpacked.ok && new TextDecoder().decode(unpacked.files.get(HEAD))).toMatch(/^version: "?1\.0\.0"?$/m)
    const names = (await r.m.inA((tx) => RELEASES.list(tx, RUNTIME))).filter((one) => one.package === first.package).map(({ version, signedAt }) => [version, signedAt !== undefined])
    expect(names.toSorted()).toEqual([['1.0.0', true], ['1.1.0', false]])
    // a third time, with its own newer tests: nobody can run them, because the newest version is another one
    expect(await r.get(id, signed.id)).not.toHaveProperty('again')
  })

  test('once more after that: the chain has one that counts', async () => {
    const { id, first } = await released()
    const again = async (of: StudioRelease, model: string) => {
      const report = await testsAgain(id, { models: { main: model } })
      const asked = await made(asks(id, of.id, report.id))
      await r.approve(id, asked.id)
      return r.sign(id, asked.id)
    }
    const second = await again(first, 'made-up-2')
    const third = await again(second, 'made-up-3')
    expect(await states(id)).toEqual(['1.0.0 published', '1.0.0 replaced', '1.0.0 replaced'])
    expect([(await r.get(id, first.id)).release.replacedBy, (await r.get(id, second.id)).release.replacedBy]).toEqual([second.id, third.id])
    expect((await listOf(first.digest)).map(({ file }) => file.digest)).toEqual([third.published!.file.digest])
    // the first ones cannot be signed, taken back or asked for any more
    const last = (await r.get(id, third.id)).report!
    expect(await r.conflict(asks(id, first.id, last.id))).toMatchObject({ reason: 'not_open', message: 'The same files were signed again since then. That later release counts.' })
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${second.id}/take-back`, { words: 'Wrong one' }))).toMatchObject({ reason: 'not_open' })
  })
})

describe('what does not go', () => {
  test('without newer tests, with tests that failed, with others than the person saw, and for a release that is only for tests', async () => {
    const { id, first } = await released()
    const { report } = await r.get(id, first.id)
    expect(await r.conflict(asks(id, first.id, report!.id))).toMatchObject({ reason: 'no_newer_tests' })
    const bad = await testsAgain(id, { failed: ['small-refund'] })
    expect((await r.get(id, first.id, A.editor)).again).toMatchObject({ report: { result: 'failed' }, mayAsk: false })
    const refused = await r.conflict(asks(id, first.id, bad.id))
    expect([refused.reason, refused.needs?.map(({ code }) => code)]).toEqual(['not_ready', ['tests']])
    const good = await testsAgain(id)
    expect(await r.conflict(asks(id, first.id, bad.id))).toMatchObject({ reason: 'report_changed' })
    expect((await asks(id, first.id, good.id, A.editor, { words: '  ' })).status).toBe(400)
    const only = StudioRelease.parse((await r.call(A.admin, 'POST', id, '/releases', { version: (await r.number(id, '1.1.0')), words: 'Only a try', forTests: true })).body)
    await r.sign(id, only.id)
    expect(await r.conflict(asks(id, only.id, good.id))).toMatchObject({ reason: 'not_open' })
    expect(await r.get(id, only.id)).not.toHaveProperty('again')
  })

  test('newer tests that fail after the approval stop the signature, as for every release', async () => {
    const { id, first } = await released()
    const asked = await made(asks(id, first.id, (await testsAgain(id)).id))
    await r.approve(id, asked.id)
    await testsAgain(id, { failed: ['small-refund'] })
    expect(await r.conflict(signs(id, asked.id))).toMatchObject({ reason: 'not_ready' })
    expect(await states(id)).toEqual(['1.0.0 approved', '1.0.0 published'])
  })

  test('for a release that was taken back, also while somebody has asked for it', async () => {
    const { id, first } = await released()
    const report = await testsAgain(id)
    const asked = await made(asks(id, first.id, report.id))
    await r.approve(id, asked.id)
    expect((await r.call(A.owner, 'POST', id, `/releases/${first.id}/take-back`, { words: 'It pays twice' })).status).toBe(200)
    expect(await states(id)).toEqual(['1.0.0 withdrawn', '1.0.0 taken_back'])
    expect(await r.conflict(signs(id, asked.id))).toMatchObject({ reason: 'not_open' })
    expect(await r.conflict(asks(id, first.id, report.id))).toMatchObject({ reason: 'not_open', message: expect.stringContaining('taken this release back') })
    expect(await r.get(id, first.id)).not.toHaveProperty('again')
    expect(await listOf(first.digest)).toMatchObject([{ state: 'taken_back' }])
  })

  test('one that was signed again and is taken back then is taken back for every Runtime', async () => {
    const { id, first } = await released()
    const asked = await made(asks(id, first.id, (await testsAgain(id)).id))
    await r.approve(id, asked.id)
    await r.sign(id, asked.id)
    await r.call(A.owner, 'POST', id, `/releases/${asked.id}/take-back`, { words: 'It pays twice' })
    expect(await listOf(first.digest)).toMatchObject([{ state: 'taken_back' }])
    expect(await states(id)).toEqual(['1.0.0 taken_back', '1.0.0 replaced'])
  })
})

describe('who', () => {
  test('whoever wrote the version does not approve its new signature, and gives no exception for its tests', async () => {
    // an Admin wrote something of it, and the Owner approved it then
    const id = await r.approved(named())
    await r.number(id, '1.0.1', A.admin)
    await r.addReport(id)
    const asked = await r.ask(id)
    await r.approve(id, asked.id, A.owner)
    const first = await r.sign(id, asked.id)
    const bad = await testsAgain(id, { failed: ['small-refund'] })
    const exception = (who: Person) => r.call(who, 'POST', id, `/test-reports/${bad.id}/exceptions`, { rule: 'must_pass', words: 'The new model is asked again tomorrow.', until: new Date(r.m.w.clock.now + 7 * 86_400_000).toISOString().slice(0, 10) })
    expect(await r.refused(exception(A.admin))).toMatchObject({ status: 403 })
    const again = await made(asks(id, first.id, (await testsAgain(id)).id))
    expect((await r.get(id, again.id, A.admin)).mayNotReview).toBe('edited_by_you')
    expect(await r.refused(r.call(A.admin, 'POST', id, `/releases/${again.id}/approve`, { words: 'Yes', report: (await r.get(id, again.id)).report!.id }))).toMatchObject({ status: 403 })
    expect((await r.get(id, again.id, A.owner)).mayNotReview).toBeNull()
    expect(await r.refused(asks(id, first.id, bad.id, A.editor, { to: A.admin.userId }))).toMatchObject({ status: 409 })
    await r.approve(id, again.id, A.owner)
    expect(await r.sign(id, again.id)).toMatchObject({ state: 'published' })
  })

  test('nobody without the right, of another organisation, or while the switch is off', async () => {
    const { B } = r.m.c.members
    const { id, first } = await released()
    const report = await testsAgain(id)
    expect(await r.refused(asks(id, first.id, report.id, A.viewer))).toMatchObject({ status: 403 })
    expect(await r.refused(asks(id, first.id, report.id, B.owner))).toMatchObject({ status: 404 })
    expect(await r.refused(asks(id, Bun.randomUUIDv7(), report.id))).toMatchObject({ status: 404 })
    const { flags } = r.m.w.deps
    const isEnabled = flags.isEnabled.bind(flags)
    flags.isEnabled = ((key, subject) => key !== 'studio.gaps.cnx' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
    try {
      expect(await r.refused(asks(id, first.id, report.id))).toMatchObject({ status: 403, code: 'feature_disabled', details: { flag: 'studio.gaps.cnx' } })
      expect(await r.get(id, first.id)).not.toHaveProperty('again')
      const need = (await r.page(id)).needs.find(({ code }) => code === 'number')
      expect(need).toMatchObject({ problem: 'taken', message: `${first.package} 1.0.0 is released already.` })
      expect(need).not.toHaveProperty('again')
    } finally {
      flags.isEnabled = isEnabled
    }
  })

  test('a request for the next version stays beside it, and the page “Home” of who approves has both', async () => {
    const { id, first } = await released()
    const report = await testsAgain(id)
    await r.number(id, '1.1.0')
    await r.addReport(id)
    const next = await r.ask(id)
    const again = await made(asks(id, first.id, report.id))
    expect((await r.page(id)).open.map((one) => one.id).toSorted()).toEqual([next.id, again.id].toSorted())
    const home = await r.m.w.call(A.admin, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/home`)
    const waits = home.body.waiting.filter((one: { studioProjectId?: string }) => one.studioProjectId === id).map((one: { releaseId: string }) => one.releaseId)
    expect(waits.toSorted()).toEqual([next.id, again.id].toSorted())
    // each of them goes its own way
    await r.approve(id, next.id).then(() => r.sign(id, next.id))
    await r.approve(id, again.id).then(() => r.sign(id, again.id))
    expect((await states(id)).toSorted()).toEqual(['1.0.0 published', '1.0.0 replaced', '1.1.0 published'])
  })
})

describe('at the same moment', () => {
  test('two people ask, two people sign: one request and one signature', async () => {
    const { id, first } = await released()
    const report = await testsAgain(id)
    const both = await Promise.all([asks(id, first.id, report.id), asks(id, first.id, report.id, A.admin)])
    expect(both.map(({ status }) => status).toSorted()).toEqual([201, 409])
    const release = StudioRelease.parse(both.find(({ status }) => status === 201)!.body)
    expect(both.find(({ status }) => status === 409)!.body.error.details).toMatchObject({ reason: 'already_asked', release: { id: release.id } })
    await r.approve(id, release.id)
    const signed = await Promise.all([signs(id, release.id), signs(id, release.id, A.admin)])
    expect(signed.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(await states(id)).toEqual(['1.0.0 published', '1.0.0 replaced'])
  })
})

test('with a key that stays with the customer: Studio gives out the new statement, and the signature of the one before does not fit it', async () => {
  const { id, first } = await released()
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string
  const set = await r.signing(A.owner, 'POST', '/key', { heldBy: 'customer', name: 'Safe of Acme', publicKey: pem, instead: (await r.key()).key!.id })
  expect(set.status).toBe(200)
  const keyId = StudioSigning.parse(set.body).key!.id
  const sealed = async (release: string) => sign(null, Buffer.from(StudioReleaseStatement.parse((await r.call(A.owner, 'GET', id, `/releases/${release}/statement`)).body).toSign, 'base64'), privateKey).toString('base64')
  const again = async (before: string) => {
    const release = await made(asks(id, before, (await testsAgain(id)).id))
    await r.approve(id, release.id)
    return release.id
  }
  const put = (release: string, signature: string) => r.call(A.owner, 'POST', id, `/releases/${release}/sign`, { keyId, signature })
  const second = await again(first.id)
  const signature = await sealed(second)
  expect((await put(second, signature)).body).toMatchObject({ state: 'published', againOf: first.id, published: { key: 'Safe of Acme' } })
  expect(await verifyRelease(await r.file(id, second), { keys: [{ name: 'Safe', public_key: pem, state: 'active' }] })).toMatchObject({ ok: true })

  A = { ...A, owner: await r.fresh(A.owner), admin: await r.fresh(A.admin) }
  const third = await again(second)
  expect(await r.conflict(put(third, signature))).toMatchObject({ reason: 'signature', message: expect.stringContaining('does not fit') })
  expect(await states(id)).toEqual(['1.0.0 approved', '1.0.0 published', '1.0.0 replaced'])
  expect((await put(third, await sealed(third))).status).toBe(200)
  expect(await states(id)).toEqual(['1.0.0 published', '1.0.0 replaced', '1.0.0 replaced'])
})
