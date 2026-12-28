/**
 * LIB-2 (#2077): skills out of a connected repository, with the fake GitHub behind the real client. What a person looked at is what comes in, whatever
 * is pushed meanwhile, and when the host is away nothing half stays. Run by `bun run test:platform studio/skills`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { wordsOf } from '@nexgile/agent-spec/files'
import { StudioSkill, StudioSkillsFound, type StudioSkillLookFor } from '@nexgile/platform-client'
import { gitBlobSha } from '../../../specs/repo-sync/git-host.ts'
import { errorOf, LETTERS, PICTURE, skillsWorld, textOf, type SkillsWorld } from './skills-world.ts'

setDefaultTimeout(120_000)

let s: SkillsWorld
beforeAll(async () => {
  s = await skillsWorld('skills-git')
}, 120_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.w.t.admin`delete from studio_texts where org_id = ${s.A}`
})
afterAll(() => s?.close(), 60_000)

const below = (folder: string, files: Record<string, unknown>) => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${folder}/${path}`, content])) as Record<string, string | Uint8Array>
const push = (files: Parameters<SkillsWorld['push']>[0], options = {}) => s.push(files, { told: false, ...options })
const ask = (body: Partial<StudioSkillLookFor> = {}, who = s.c.members.A.editor) => s.w.call(who, 'POST', `${s.base}/skills/look`, { repositoryId: s.repositoryId, ...body })
async function look(body?: Partial<StudioSkillLookFor>): Promise<StudioSkillsFound> {
  const answer = await ask(body)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioSkillsFound.parse(answer.body)
}
const fromGit = (commit: string, folder: string) => ({ kind: 'git' as const, repositoryId: s.repositoryId, commit, folder })
const reason = (answer: { body: unknown }) => errorOf(answer).details?.reason

test('a look says what is in a folder, and what comes in is the commit that was looked at', async () => {
  const commit = await push({ ...below('know-how/refund-letters', LETTERS), 'know-how/README.md': 'Beside the skills.\n', 'know-how/prices/SKILL.md': '---\nname: read-prices\ndescription: How to read: a price list\nversion: 1.10\n---\n\nRead it.\n' })
  const found = await look({ folder: 'know-how' })
  expect([found.commit, found.isMore, found.skills.map(({ folder, name, mistakes }) => [folder, name, mistakes])]).toEqual([commit, false, [['know-how/prices', 'read-prices', []], ['know-how/refund-letters', 'refund-letters', []]]])
  expect(found.url).toContain(commit)
  expect(found.skills[0]!.notes).toEqual([{ code: 'head_written' }, { code: 'field_left', field: 'version' }])
  expect(found.skills[1]).toMatchObject({ list: [{ path: 'SKILL.md' }, { path: 'assets/head.png', sizeBytes: PICTURE.byteLength }, { path: 'examples/three-letters.md' }, { path: 'scripts/days_late.py', runsIn: 'python' }], notes: [], notices: [], has: null })
  expect(await s.list()).toEqual([])

  // somebody pushes before the person has pressed the button
  await push({ 'know-how/refund-letters/examples/three-letters.md': 'Something else.\n' })
  const { skill, shown } = await s.taken({ given: fromGit(commit, 'know-how/refund-letters') })
  expect(shown).toMatchObject({ text: LETTERS['SKILL.md'], source: { kind: 'git', repository: 'octo-org/alpha', commit, folder: 'know-how/refund-letters', url: found.url } })
  expect(skill).toMatchObject({ source: 'git', waiting: 1, files: 4 })
  const file = async (path: string) => ((await s.w.call(s.c.members.A.viewer, 'GET', `${s.base}/skills/${skill.id}/versions/1/file?path=${encodeURIComponent(path)}`)).body as { content: string }).content
  expect([await file('assets/head.png'), await file('examples/three-letters.md')]).toEqual([wordsOf(PICTURE), LETTERS['examples/three-letters.md'] as string])

  // the library knows it from now on, and hears of the newer one
  const again = await look({ folder: 'know-how/refund-letters', ref: 'main' })
  expect(again.skills.map(({ folder, has }) => [folder, has])).toEqual([['know-how/refund-letters', { id: skill.id, title: 'Refund letters', newest: 1, same: false }]])
  expect((await look({ folder: 'know-how/refund-letters', ref: commit })).skills[0]!.has).toMatchObject({ same: true })
  const next = StudioSkill.parse((await s.write(skill.id, { given: fromGit(again.commit, 'know-how/refund-letters') })).body)
  expect(next.versions.map(({ version, source }) => [version, source.kind === 'git' && source.commit])).toEqual([[2, again.commit], [1, commit]])
})

test('a branch, a tag and a commit are names of a place; what is none of them is said', async () => {
  const commit = await push(below('at-a-tag', { 'SKILL.md': textOf('at-a-tag', 'Of the tag.', 'x\n') }))
  s.git(['tag', 'v1.0', commit])
  await push({ 'at-a-tag/SKILL.md': null, 'elsewhere/SKILL.md': textOf('elsewhere', 'Later.', 'x\n') })
  s.git(['update-ref', 'refs/heads/feature/skills', commit])
  for (const ref of ['v1.0', commit, 'feature/skills']) expect((await look({ ref, folder: 'at-a-tag' })).commit).toBe(commit)
  for (const [body, status, why] of [
    [{ ref: 'no-such-branch' }, 404, 'no_ref'], [{ ref: 'f'.repeat(40) }, 404, 'no_ref'], [{ folder: 'at-a-tag' }, 404, 'no_skill'], [{ folder: 'no/such/folder' }, 404, 'no_skill'],
    [{ repositoryId: Bun.randomUUIDv7() }, 404, undefined], [{ folder: '../etc' }, 400, undefined], [{ folder: '/x' }, 400, undefined], [{ ref: 'a\nb' }, 400, undefined],
  ] as const) {
    const answer = await ask(body)
    expect([body, answer.status, reason(answer)]).toEqual([body, status, why])
  }
  const above = await s.create({ given: fromGit(commit, '') })
  expect([above.status, reason(above)]).toEqual([404, 'no_skill'])
})

test('a whole repository can be one skill, and what a program keeps for itself stays out', async () => {
  await push({ 'SKILL.md': textOf('all-of-it', 'The whole repository.', 'x\n'), '.github/workflows/ci.yml': 'on: push\n', '.gitignore': 'x\n' })
  const { skills: [one] } = await look()
  expect(one).toMatchObject({ folder: '', name: 'all-of-it', mistakes: [] })
  expect(one!.list.map(({ path }) => path).filter((path) => path.startsWith('.'))).toEqual([])
  await push({ 'SKILL.md': null })
})

test('links, files that Git LFS keeps elsewhere, files that are too large, and names that no other computer can have', async () => {
  const good = { 'SKILL.md': textOf('odd', 'Odd files.', 'x\n') }
  const mistakesOf = async (more: Record<string, unknown>) => {
    const commit = await push({ ...below('odd', good), ...below('odd', more) } as never)
    const [skill] = (await look({ folder: 'odd', ref: commit })).skills
    const answer = await s.create({ title: 'Odd', given: fromGit(commit, 'odd') })
    if (skill!.mistakes.length > 0) expect([answer.status, reason(answer)]).toEqual([400, 'skill'])
    else expect(answer.status).toBe(201)
    await push(Object.fromEntries(Object.keys({ ...good, ...more }).map((path) => [`odd/${path}`, null])))
    return { mistakes: skill!.mistakes.map(({ file }) => file), notes: skill!.notes }
  }
  expect(await mistakesOf({ 'large.bin': new Uint8Array(1024 * 1024 + 1).fill(3) })).toMatchObject({ mistakes: ['large.bin'] })
  expect(await mistakesOf({ 'model.bin': 'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n' })).toMatchObject({ mistakes: ['model.bin'] })
  expect(await mistakesOf({ 'a.md': 'x', 'A.md': 'y' })).toMatchObject({ mistakes: ['a.md'] })
  expect(await mistakesOf({ 'out\\side.md': 'x' })).toMatchObject({ mistakes: ['out\\side.md'] })
  // a link comes in as nothing, and is named
  expect(await mistakesOf({ 'secrets.md': { link: '../../etc/passwd' } })).toEqual({ mistakes: [], notes: [{ code: 'link_left', file: 'secrets.md' }] })
  expect((await s.list()).map(({ name, files }) => [name, files])).toEqual([['odd', 1]])
})

test('many skills: the first ones are shown, and a word that there are more', async () => {
  const many = Object.fromEntries(Array.from({ length: 105 }, (_, at) => [`many/skill-${String(at).padStart(3, '0')}/SKILL.md`, textOf(`skill-${String(at).padStart(3, '0')}`, 'One of many.', 'x\n')]))
  await push(many)
  const found = await look({ folder: 'many' })
  expect([found.skills.length, found.isMore, found.skills[0]!.name]).toEqual([100, true, 'skill-000'])
  await push(Object.fromEntries(Object.keys(many).map((path) => [path, null])))
})

test('the host is away while a skill comes in: it is said, nothing half stays, and the next try works', async () => {
  const commit = await push(below('away', LETTERS))
  // some files come, and one of them does not
  s.gh.fault({ path: new RegExp(`/git/blobs/${gitBlobSha(PICTURE)}$`), status: 502 })
  try {
    const answer = await s.create({ given: fromGit(commit, 'away') })
    expect([answer.status, errorOf(answer).code]).toEqual([503, 'unavailable'])
  } finally {
    s.gh.clearFaults()
  }
  expect(await s.list()).toEqual([])
  const [{ n }] = await s.w.t.admin`select count(*)::int as n from studio_text_files where org_id = ${s.A}` as [{ n: number }]
  expect(n).toBe(0)
  expect((await s.create({ given: fromGit(commit, 'away') })).status).toBe(201)
})

test('a repository that is disconnected, and one of another organisation, give nothing', async () => {
  const commit = await push(below('gone', LETTERS))
  await s.w.t.admin`update repositories set removed_at = now() where id = ${s.repositoryId}`
  try {
    for (const answer of [await ask({ folder: 'gone' }), await s.create({ given: fromGit(commit, 'gone') })]) expect([answer.status, reason(answer)]).toEqual([409, 'repository_removed'])
  } finally {
    await s.w.t.admin`update repositories set removed_at = null where id = ${s.repositoryId}`
  }
  const other = await s.w.call(s.c.members.B.editor, 'POST', `/api/v1/orgs/${s.c.orgB.id}/studio/skills/look`, { repositoryId: s.repositoryId })
  expect([other.status, other.text.includes('octo-org')]).toEqual([404, false])
})
