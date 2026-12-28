/**
 * OPN-1 on PostgreSQL through platform-api: a build server sends a whole package with a token. What it is told about a mistake, what happens
 * to changes of others, and that the same request twice does its work once. Run by `bun run test:platform studio/programs/__tests__/send`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_PIPELINE_LIMITS, StudioChangedSince, StudioPackageChecked, StudioProject, StudioVersionList, type StudioFileInput } from '@nexgile/platform-client'
import { packageForm } from '../../../../test/helpers/package-form.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { ENTRIES, HEAD } from '../../releases/__tests__/releases-world.ts'
import { pipelineWorld, type PipelineWorld } from './pipeline-world.ts'

setDefaultTimeout(120_000)

let p: PipelineWorld
beforeAll(async () => {
  p = await pipelineWorld('programs-send')
})
afterAll(() => p?.close())
beforeEach(() => {
  p.r.m.w.clock.now += 61_000
})

const SKILL = 'skills/refund-letters/SKILL.md'
const RULE = 'ontology/rules/refund-allowed.yaml'
const text = (path: string) => REFUND.find((file) => file.path === path)!.content
const changed = (change: Record<string, string | null>, files: readonly StudioFileInput[] = REFUND): StudioFileInput[] => [
  ...files.filter(({ path }) => !(path in change)), ...Object.entries(change).flatMap(([path, content]) => (content === null ? [] : [{ path, content }])),
]
/** The example with another number, which makes it another package. */
const numbered = (version: string, change: Record<string, string | null> = {}) => changed({ [HEAD]: text(HEAD).replace(/^version: .*$/m, `version: "${version}"`), ...change })
const asRecord = (files: readonly StudioFileInput[]) => Object.fromEntries(files.map(({ path, content }) => [path, content]))
const errorOf = ({ status, body }: Answer) => [status, body?.error?.code]
const reasonOf = ({ status, body }: Answer) => [status, body?.error?.details?.reason]
const empty = async (): Promise<string> => StudioProject.parse((await p.call(p.build, 'POST', '/projects', { title: 'Refunds' })).body).id
const changedSince = (answer: Answer) => {
  expect(errorOf(answer)).toEqual([409, 'conflict'])
  return StudioChangedSince.parse(answer.body.error.details)
}

describe('a package that a build server sends', () => {
  test('is the newest version, exactly as it was in the archive, and the record names the token', async () => {
    const id = await empty()
    const sent = await p.send(id, REFUND, { message: 'Build 4711', tests: 'no' })
    expect(sent).toMatchObject({ version: 2, saved: true, joined: null, left: { total: 0, files: [] }, tests: { state: 'not_started', why: 'not_asked', run: null } })
    // the files say that these entries are approved. Only a person in Studio can do that
    expect(sent.map).toEqual({ approved: 0, notApproved: ENTRIES.length })
    expect(await p.files(id)).toEqual(asRecord(REFUND))
    const { versions } = StudioVersionList.parse((await p.call(p.build, 'GET', `/projects/${id}/versions`)).body)
    expect(versions[0]).toMatchObject({ version: 2, message: 'Build 4711', author: { id: p.A.editor.userId, token: 'build-server' } })
    const rows = await p.r.m.w.t.admin`select actor_type, actor_id from audit_events where action = 'studio.version.saved' and target_id = ${id}`
    expect(rows.map((row: { actor_type: string; actor_id: string }) => [row.actor_type, row.actor_id])).toEqual([['api_token', p.build.id]])
  })

  test('takes away what is not in it any more, and comes as .tar.gz, .tar or .zip', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    for (const [n, kind] of (['tar.gz', 'tar', 'zip'] as const).entries()) {
      const files = numbered(`4.${n}.0`, { 'tests/small-refund.yaml': n % 2 === 0 ? null : text('tests/small-refund.yaml') })
      const form = kind === 'tar' ? packageForm(await new Bun.Archive(asRecord(files)).bytes(), { tests: 'no' }) : packageForm(files, { tests: 'no' }, kind)
      const answer = await p.call(p.build, 'POST', `/projects/${id}/package`, form)
      expect([kind, answer.status, answer.body.version]).toEqual([kind, 201, 3 + n])
      expect(await p.files(id)).toEqual(asRecord(files))
    }
  })

  test('that is exactly the newest one makes no other version', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    for (const again of [1, 2]) expect([again, await p.send(id, REFUND, { tests: 'no', message: 'Again' })]).toEqual([again, expect.objectContaining({ version: 2, saved: false, joined: null })])
    expect(await p.version(id)).toBe(2)
  })

  test('says which files of the archive are no part of a package, and leaves them out', async () => {
    const id = await empty()
    const bytes = new Bun.Archive({ ...Object.fromEntries(REFUND.map(({ path, content }) => [`refund/${path}`, content])), 'refund/README.md': '# Refunds', 'other/LICENSE': 'MIT' }, { compress: 'gzip' })
    const sent = await p.send(id, await bytes.bytes(), { tests: 'no' })
    expect(sent.left.total).toBe(2)
    expect(sent.left.files.map(({ file, why }) => [file, why]).sort()).toEqual([['README.md', 'no_part'], ['other/LICENSE', 'outside']])
    expect(await p.files(id)).toEqual(asRecord(REFUND))
  })

  test('of 2,000 files is taken in one request, and one file more is refused', async () => {
    const id = await empty()
    // a package has at most 1,000 files of one kind
    const copy = (path: string, name: string, n: number) => ({ path: path.replace(name, `${name}-${n}`), content: text(path).replaceAll(name, `${name}-${n}`) })
    const more = Array.from({ length: 2_000 - REFUND.length }, (_, n) => (n % 2 ? copy('tests/small-refund.yaml', 'small-refund', n) : copy(RULE, 'refund-allowed', n)))
    const files = [...REFUND, ...more]
    const from = performance.now()
    const sent = await p.send(id, files, { tests: 'no' })
    expect([sent.version, Object.keys(await p.files(id)).length]).toEqual([2, 2_000])
    expect(performance.now() - from).toBeLessThan(30_000)
    const tooMany = new Bun.Archive(Object.fromEntries([...files, { path: 'tests/last.yaml', content: 'id: last\n' }].map(({ path, content }) => [path, content])), { compress: 'gzip' })
    const { mistakes, total } = await p.mistakes(p.sending(id, await tooMany.bytes()))
    expect([total, mistakes[0]!.code, mistakes[0]!.file]).toEqual([1, 'too_large', ''])
    expect(await p.version(id)).toBe(2)
  })

  test('of almost 20 MB is taken, also as a .tar that nothing makes smaller, and a larger one hears why not', async () => {
    const id = await empty()
    // texts that hardly get smaller: 22 documents of 880 KB
    const documents = (count: number) => Array.from({ length: count }, (_, n) => {
      const words = crypto.getRandomValues(new Uint8Array(60_000)).toBase64()
      return { path: `documents/part-${n}.md`, content: `---\nid: part-${n}\ntitle: Part ${n}\n---\n\n${`${words.replace(/.{100}/g, '$&\n')}\n`.repeat(12).slice(0, 880_000)}\n` }
    })
    const files = [...REFUND, ...documents(22)]
    const tar = await new Bun.Archive(asRecord(files)).bytes()
    expect(tar.byteLength).toBeGreaterThan(19_000_000)
    const from = performance.now()
    const { status, body } = await p.call(p.build, 'POST', `/projects/${id}/package`, packageForm(tar, { tests: 'no' }))
    expect([status, body.version, body.error]).toEqual([201, 2, undefined])
    expect(performance.now() - from).toBeLessThan(30_000)
    expect((await p.files(id))['documents/part-21.md']).toBe(files.at(-1)!.content)
    const { mistakes } = await p.mistakes(p.sending(id, await new Bun.Archive(asRecord([...REFUND, ...documents(24)])).bytes()))
    expect(mistakes[0]).toMatchObject({ code: 'too_large', message: expect.stringContaining('20 MB') })
    const huge = await p.sending(id, new Uint8Array(33 * 1024 * 1024))
    expect([huge.status, huge.body.error.code]).toEqual([413, 'payload_too_large'])
    expect(await p.version(id)).toBe(2)
  })

  test('with names and texts of every script stays as it is', async () => {
    const id = await empty()
    const words = 'Rückgabe 📦 استرداد 退款 <b>bold</b> ' + 'x'.repeat(200)
    const files = changed({ [SKILL]: `${text(SKILL)}\n${words}\n` })
    await p.send(id, files, { tests: 'no', message: 'Rückgabe 📦 استرداد <b>4711</b>' })
    expect(await p.files(id)).toEqual(asRecord(files))
    const [version] = await p.r.m.w.t.admin`select message from studio_versions where project_id = ${id} and version = 2`
    expect(version.message).toBe('Rückgabe 📦 استرداد <b>4711</b>')
  })
})

describe('a package with a mistake', () => {
  test('is not kept. The answer names the file and the line, and after the repair it goes through', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    const broken = numbered('5.0.0', { 'workflows/refund.yaml': text('workflows/refund.yaml').replace('id: read-letter', 'id: read-letter\n    surprise: 1') })
    const answer = await p.sending(id, broken)
    const { mistakes, total } = await p.mistakes(Promise.resolve(answer))
    const line = broken.find(({ path }) => path === 'workflows/refund.yaml')!.content.split('\n').findIndex((one) => one.includes('surprise')) + 1
    expect(total).toBeGreaterThan(0)
    expect(mistakes.map((one) => [one.file, one.line])).toContainEqual(['workflows/refund.yaml', line])
    expect(answer.body.error.message).toContain('workflows/refund.yaml, line ')
    expect(await p.version(id)).toBe(2)
    expect((await p.send(id, numbered('5.0.0'), { tests: 'no' })).version).toBe(3)
  })

  test('and one that is no YAML, no text, or misses a file that it names: each says where', async () => {
    const id = await empty()
    const noYaml = await p.mistakes(p.sending(id, changed({ [RULE]: 'id: [open\nname: "x\n' })))
    expect(noYaml.mistakes[0]).toMatchObject({ file: RULE, line: expect.any(Number) })
    const noText = new Bun.Archive({ ...asRecord(REFUND), [RULE]: new Uint8Array([0xff, 0xfe, 0x00, 0x41]) }, { compress: 'gzip' })
    expect((await p.mistakes(p.sending(id, await noText.bytes()))).mistakes[0]).toMatchObject({ file: RULE })
    const missing = await p.mistakes(p.sending(id, changed({ [RULE]: null })))
    expect(missing.mistakes.length).toBeGreaterThan(0)
    expect(missing.mistakes.every(({ file }) => file !== '')).toBe(true)
    expect(await p.version(id)).toBe(1)
  })

  test('hundreds of them: the first hundred are named, and all of them are counted', async () => {
    const id = await empty()
    const many = Array.from({ length: 150 }, (_, n) => ({ path: `ontology/rules/broken-${n}.yaml`, content: `id: broken-${n}\nsurprise: ${n}\n` }))
    const { mistakes, total } = await p.mistakes(p.sending(id, [...REFUND, ...many]))
    expect(mistakes).toHaveLength(STUDIO_PIPELINE_LIMITS.findings)
    expect(total).toBeGreaterThanOrEqual(150)
  })

  test('no archive, a damaged one, an empty one, one without a package and one with two: each in words that help', async () => {
    const id = await empty()
    const whole = await new Bun.Archive(asRecord(REFUND), { compress: 'gzip' }).bytes()
    const twice = await new Bun.Archive({ 'a/agent-package.yaml': text(HEAD), 'b/agent-package.yaml': text(HEAD) }, { compress: 'gzip' }).bytes()
    const cases: Array<[Uint8Array, string]> = [
      [new TextEncoder().encode('hello'), 'no_archive'], [whole.slice(0, whole.length / 2), 'no_archive'],
      [await new Bun.Archive({ 'README.md': 'x' }, { compress: 'gzip' }).bytes(), 'no_package'], [twice, 'several_packages'],
    ]
    for (const [bytes, code] of cases) {
      const { mistakes, total } = await p.mistakes(p.sending(id, bytes))
      expect([total, mistakes[0]!.code, mistakes[0]!.fix.length > 10]).toEqual([1, code, true])
    }
    expect(await p.version(id)).toBe(1)
  })

  test('the check alone says the same, and keeps nothing', async () => {
    const id = await empty()
    const checking = (what: readonly StudioFileInput[]) => p.call(p.build, 'POST', `/projects/${id}/package/check`, packageForm(what))
    const good = await checking(REFUND)
    expect(good.status).toBe(200)
    const checked = StudioPackageChecked.parse(good.body)
    expect(checked.files).toBe(REFUND.length)
    const bad = changed({ [RULE]: `${text(RULE)}\nsurprise: 1\n` })
    expect(await p.mistakes(checking(bad))).toEqual(await p.mistakes(p.sending(id, bad)))
    expect(await p.version(id)).toBe(1)
    const sent = await p.send(id, REFUND, { tests: 'no' })
    expect([sent.check, sent.left]).toEqual([checked.check, checked.left])
  })
})

describe('the same request twice', () => {
  const versions = async (id: string) => (await p.r.m.w.t.admin`select count(*)::int as n from studio_versions where project_id = ${id}`)[0].n
  test('with the same key: the same answer, and the work is done once, also when the form is written in another way', async () => {
    const id = await empty()
    const key = { 'idempotency-key': crypto.randomUUID() }
    const first = await p.sending(id, REFUND, { tests: 'no', message: 'Build 1' }, key)
    expect(first.status).toBe(201)
    // each form has a boundary of its own, so the bytes of the two requests differ
    const second = await p.sending(id, REFUND, { message: 'Build 1', tests: 'no' }, key)
    expect([second.status, second.body, second.headers.get('idempotent-replayed')]).toEqual([201, first.body, 'true'])
    expect(await versions(id)).toBe(2)
    // the same key for something else is a mistake of the caller
    for (const other of [p.sending(id, numbered('6.0.0'), { tests: 'no', message: 'Build 1' }, key), p.sending(id, REFUND, { tests: 'no', message: 'Build 2' }, key)]) {
      expect(reasonOf(await other)).toEqual([409, 'idempotency_key_reused'])
    }
    expect(await versions(id)).toBe(2)
  })

  test('at the same moment, with one key, with two and without: one version', async () => {
    const id = await empty()
    const key = { 'idempotency-key': crypto.randomUUID() }
    const sending = (headers: Record<string, string>) => p.sending(id, REFUND, { tests: 'no' }, headers)
    const answers = await Promise.all([sending(key), sending(key), sending({ 'idempotency-key': crypto.randomUUID() }), sending({}), sending({})])
    // the second one with the same key may hear that the first one still works
    for (const answer of answers) expect(answer.status === 201 || reasonOf(answer)[1] === 'idempotency_in_progress').toBe(true)
    expect(answers.filter(({ body }) => body.saved === true).length).toBeGreaterThanOrEqual(1)
    expect(new Set(answers.filter(({ status }) => status === 201).map(({ body }) => body.version))).toEqual(new Set([2]))
    expect(await versions(id)).toBe(2)
  })
})

describe('changes of others', () => {
  test('are never lost without a word: 409 says which version is there, and what to do', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    // the token's own versions follow each other
    expect((await p.send(id, numbered('7.0.0'), { tests: 'no' })).version).toBe(3)
    await p.r.m.save(id, [{ path: 'tests/by-hand.yaml', content: text('tests/small-refund.yaml').replaceAll('small-refund', 'by-hand') }])
    const refused = await p.sending(id, numbered('7.1.0'), { tests: 'no' })
    expect(changedSince(refused)).toEqual({ reason: 'changed_since', currentVersion: 4, sentVersion: 3 })
    expect(refused.body.error.message).toContain('"base"')
    expect(await p.version(id)).toBe(4)
    // the package was made from version 3: what the person did since then stays
    const joined = await p.send(id, numbered('7.1.0'), { base: '3', tests: 'no' })
    expect([joined.version, joined.saved, joined.joined !== null]).toEqual([5, true, true])
    expect(Object.keys(await p.files(id))).toContain('tests/by-hand.yaml')
    expect((await p.files(id))[HEAD]).toContain('version: "7.1.0"')
    // now there is something in it that the build server does not have: it has to say again what it knows
    expect(changedSince(await p.sending(id, numbered('7.2.0'), { tests: 'no' }))).toEqual({ reason: 'changed_since', currentVersion: 5, sentVersion: null })
    // `newest` puts it in the place of whatever is there
    expect((await p.send(id, numbered('7.2.0'), { base: 'newest', tests: 'no' })).version).toBe(6)
    expect(await p.files(id)).toEqual(asRecord(numbered('7.2.0')))
    expect((await p.send(id, numbered('7.3.0'), { tests: 'no' })).version).toBe(7)
  })

  test('of the same line in the same file: 409 with the place, and nothing is saved', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    await p.r.number(id, '8.0.0')
    const refused = await p.sending(id, numbered('8.5.0'), { base: '2', tests: 'no' })
    expect(errorOf(refused)).toEqual([409, 'conflict'])
    expect(refused.text).toContain(HEAD)
    expect(await p.version(id)).toBe(3)
  })

  test('a project that a person made is not taken over by the first package', async () => {
    const id = await p.r.m.project(REFUND)
    expect(changedSince(await p.sending(id, numbered('9.0.0'), { tests: 'no' }))).toEqual({ reason: 'changed_since', currentVersion: 1, sentVersion: null })
    // exactly what is there already changes nothing for anybody, but the next one asks again
    expect((await p.send(id, REFUND, { base: '1', tests: 'no' })).saved).toBe(false)
    expect((await p.send(id, numbered('9.0.0'), { tests: 'no' })).version).toBe(2)
  })

  test('a base that is not there is a mistake of the request, not of the package', async () => {
    const id = await empty()
    for (const base of ['99', '5000']) expect((await p.sending(id, REFUND, { base, tests: 'no' })).status).toBe(404)
    for (const base of ['0', '-1', '1.5', 'latest', '', '99999999']) expect([base, ...errorOf(await p.sending(id, REFUND, { base, tests: 'no' }))]).toEqual([base, 400, 'validation_failed'])
    expect(await p.version(id)).toBe(1)
  })

  test('two people whose build servers send at the same moment: the second one hears of the first', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    const other = await p.token(p.A.admin)
    const answers = await Promise.all([p.sending(id, numbered('10.0.0'), { base: '2', tests: 'no' }), p.sending(id, numbered('10.1.0'), { base: '2', tests: 'no' }, {}, other)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(await p.version(id)).toBe(3)
  })

  test('notes on the pictures are for people: a package without any leaves them, and one with some brings its own', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    const note = (name: string) => ({ path: `notes/${name}.yaml`, content: `id: ${name}\ntext: Look here\nat: { workflow: refund, step: read-letter }\nby: Eddie Editor\non: 2026-12-28\n` })
    await p.r.m.save(id, [note('of-eddie')])
    await p.send(id, numbered('11.0.0'), { base: 'newest', tests: 'no' })
    expect(await p.files(id)).toEqual(asRecord([...numbered('11.0.0'), note('of-eddie')]))
    await p.send(id, [...numbered('11.1.0'), note('of-the-build')], { tests: 'no' })
    expect(await p.files(id)).toEqual(asRecord([...numbered('11.1.0'), note('of-the-build')]))
  })

  test('a file that is locked: 409 `locked`, and the rest of the package is not saved either', async () => {
    const id = await empty()
    await p.send(id, REFUND, { tests: 'no' })
    expect((await p.r.call(p.A.admin, 'POST', id, '/locks', { path: RULE, reason: 'The auditors read it' })).status).toBeLessThan(300)
    const refused = await p.sending(id, numbered('12.0.0', { [RULE]: `${text(RULE)}# changed\n` }), { base: 'newest', tests: 'no' })
    expect(reasonOf(refused)).toEqual([409, 'locked'])
    expect(await p.version(id)).toBe(2)
    expect((await p.send(id, numbered('12.0.0'), { base: 'newest', tests: 'no' })).version).toBe(3)
  })
})

describe('what is refused before anybody looks at the package', () => {
  const raw = (id: string, body: RequestInit['body'] | undefined, headers: Record<string, string> = {}) =>
    p.r.m.w.fetch(`http://localhost:8080/api/v1/orgs/${p.r.m.c.orgA.id}/studio/projects/${id}/package`, { method: 'POST', headers: { ...p.build.headers, ...headers }, ...(body !== undefined && { body }) })
  const codeOf = async (response: Response) => [response.status, ((await response.json()) as { error: { code: string } }).error.code]

  test('a form with a field too many, a wrong one, two files, a text in the place of the file, or no file', async () => {
    const id = await empty()
    const with_ = (change: (form: FormData) => void) => { const form = packageForm(REFUND); change(form); return form }
    const cases: Array<[FormData, string]> = [
      [with_((form) => form.append('surprise', '1')), 'surprise'], [with_((form) => form.append('tests', 'maybe')), 'tests'], [with_((form) => form.append('message', 'x'.repeat(5_000))), 'message'],
      [with_((form) => form.append('package', new File(['x'], 'second.tar.gz'))), 'package'], [with_((form) => { form.append('base', '1'); form.append('base', '2') }), 'base'],
      [with_((form) => form.set('package', 'refund.tar.gz')), 'package'], [with_((form) => form.delete('package')), 'package'], [with_((form) => form.append('message', new File(['x'], 'm.txt'))), 'message'],
    ]
    for (const [form, field] of cases) {
      const answer = await p.call(p.build, 'POST', `/projects/${id}/package`, form)
      expect([field, ...errorOf(answer)]).toEqual([field, 400, 'validation_failed'])
      expect(JSON.stringify(answer.body.error.details)).toContain(field)
    }
    expect(await p.version(id)).toBe(1)
  })

  test('another type, no body, half a form, and more than a request may bring', async () => {
    const id = await empty()
    const archive = await new Bun.Archive(asRecord(REFUND), { compress: 'gzip' }).bytes()
    expect(await codeOf(await raw(id, '{}', { 'content-type': 'application/json' }))).toEqual([415, 'unsupported_media_type'])
    expect(await codeOf(await raw(id, archive as Uint8Array<ArrayBuffer>, { 'content-type': 'application/gzip' }))).toEqual([415, 'unsupported_media_type'])
    expect((await raw(id, undefined)).status).toBeGreaterThanOrEqual(400)
    expect((await raw(id, '', { 'content-type': 'multipart/form-data; boundary=x' })).status).toBe(400)
    expect((await raw(id, '--x\r\nContent-Disposition: form-data; name="package"; filename="a"\r\n\r\nhalf', { 'content-type': 'multipart/form-data; boundary=x' })).status).toBe(400)
    expect((await raw(id, archive as Uint8Array<ArrayBuffer>, { 'content-type': 'multipart/form-data' })).status).toBe(400)
    const large = packageForm(new Uint8Array(40 * 1024 * 1024))
    expect(await codeOf(await raw(id, large))).toEqual([413, 'payload_too_large'])
    expect(await p.version(id)).toBe(1)
  })

  test('who may not: a Viewer, a token that only reads, another organisation, a guessed project, and nobody at all', async () => {
    const id = await empty()
    const viewer = await p.token(p.A.viewer)
    const reads = await p.token(p.A.editor, ['studio:read'])
    expect((await p.sending(id, REFUND, {}, {}, viewer)).status).toBe(403)
    const refused = await p.sending(id, REFUND, {}, {}, reads)
    expect([...errorOf(refused), refused.text.includes('studio:write')]).toEqual([403, 'forbidden', true])
    const { orgB, members } = p.r.m.c
    const theirs = await p.r.m.w.call(null, 'POST', `/api/v1/orgs/${orgB.id}/studio/projects/${id}/package`, packageForm(REFUND), p.build.headers)
    expect([403, 404]).toContain(theirs.status)
    expect((await p.r.m.w.call(members.B.owner, 'POST', `/api/v1/orgs/${p.r.m.c.orgA.id}/studio/projects/${id}/package`, packageForm(REFUND))).status).toBe(404)
    expect((await p.sending(crypto.randomUUID(), REFUND)).status).toBe(404)
    expect((await p.r.m.w.call(null, 'POST', `/api/v1/orgs/${p.r.m.c.orgA.id}/studio/projects/${id}/package`, packageForm(REFUND))).status).toBe(401)
    expect(await p.version(id)).toBe(1)
  })
})
