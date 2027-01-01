/** The files of a model out of a folder of a connected repository (DRF-4), with the fake GitHub behind the real client: only files that can hold a model, as texts, and only for whoever may read them there. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { COMPANY_MODEL_LIMITS, CompanyModelFolder } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { gitWorld, type GitWorld } from '../../../studio/git/__tests__/git-world.ts'

setDefaultTimeout(120_000)

let g: GitWorld
let editor: Person
const flag = async (on: boolean) => {
  await g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await g.w.deps.flags.refresh()
}
beforeAll(async () => {
  g = await gitWorld('model-folder')
  editor = g.c.members.A.editor
  await flag(true)
}, 120_000)
// the limit of a minute is not what these tests are about
beforeEach(() => { g.w.clock.now += 61_000 })
afterAll(() => g?.close(), 60_000)

const push = (files: Parameters<GitWorld['push']>[0], options = {}) => g.push(files, { told: false, ...options })
const ask = (query: Record<string, string> = {}, who = editor, orgId = g.A) => g.w.call(who, 'GET', `/api/v1/orgs/${orgId}/company-map/models/folder?${new URLSearchParams({ repositoryId: g.repositoryId, ...query })}`)
async function folder(query?: Record<string, string>): Promise<CompanyModelFolder> {
  const answer = await ask(query)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return CompanyModelFolder.parse(answer.body)
}
const MODEL = 'metrics: []\n'

test('the files that can hold a model, by their place in the folder, with the commit that they are of', async () => {
  const commit = await push({ 'analytics/models/shop.yml': MODEL, 'analytics/models/deep/more.yaml': '# Umsätze\n', 'analytics/models/orders.sql': 'select 1\n', 'analytics/README.md': '# Read me\n', 'elsewhere/other.yml': 'x: 1\n' })
  const answer = await ask({ path: 'analytics' })
  expect(answer.headers.get('cache-control')).toBe('no-store')
  const found = await folder({ path: 'analytics' })
  expect([found.branch, found.commit, found.files.map(({ path }) => path), found.left]).toEqual(['main', commit, ['models/deep/more.yaml', 'models/shop.yml'], []])
  expect(found.files.map(({ text }) => text)).toEqual(['# Umsätze\n', MODEL])
  expect(found.others).toBe(2)
  // one file, by its path
  expect((await folder({ path: 'analytics/models/shop.yml' })).files).toEqual([{ path: 'analytics/models/shop.yml', text: MODEL }])
  // and another branch
  const other = await push({ 'analytics/models/shop.yml': 'metrics: [1]\n' }, { branch: 'feature/numbers', onto: commit })
  expect(await folder({ path: 'analytics/models', branch: 'feature/numbers' })).toMatchObject({ branch: 'feature/numbers', commit: other, files: [{ path: 'deep/more.yaml' }, { path: 'shop.yml', text: 'metrics: [1]\n' }] })
})

test('a link is not followed, and what is no text is said by its name', async () => {
  await push({ 'odd/a.yml': MODEL, 'odd/secrets.yml': { link: '../../../etc/passwd' }, 'odd/b.yml': Uint8Array.from([0xff, 0xfe, 0x00, 0x41]), 'odd/c.yml': new TextEncoder().encode('a: "\0"\n') })
  const found = await folder({ path: 'odd' })
  expect([found.files.map(({ path }) => path), found.left]).toEqual([['a.yml'], ['b.yml', 'c.yml']])
  expect(JSON.stringify(found)).not.toContain('passwd')
})

test('what is not there, and a path that leads out of the repository', async () => {
  await push({ 'models/shop.yml': MODEL })
  for (const [query, status] of [
    [{ path: 'no/such/folder' }, 404], [{ branch: 'no-such-branch' }, 404], [{ path: '../etc' }, 400], [{ path: '/models' }, 400], [{ path: 'models/' }, 400], [{ path: 'a\nb' }, 400], [{ path: './models' }, 400], [{ branch: '' }, 400], [{ path: 'x'.repeat(1_001) }, 400],
    [{ repositoryId: Bun.randomUUIDv7() }, 404], [{ repositoryId: 'octo-org/alpha' }, 400], [{ ref: 'main' }, 400],
  ] as const) {
    const answer = await ask(query as never)
    expect([query, answer.status]).toEqual([query, status])
  }
})

test('a folder that is too large says so, and one file of it comes', async () => {
  const half = 'x'.repeat(Math.floor(COMPANY_MODEL_LIMITS.folderBytes / 2) + 10)
  await push({ 'large/a.yml': half, 'large/b.yml': `${half}y` })
  const answer = await ask({ path: 'large' })
  expect([answer.status, answer.body.error.details?.reason]).toEqual([409, 'too_large'])
  expect((await folder({ path: 'large/a.yml' })).files[0]!.text).toHaveLength(half.length)
  await push({ 'large/a.yml': null, 'large/b.yml': null })
})

test('only whoever may write in the map, and only while it is on', async () => {
  const { admin, viewer } = g.c.members.A
  expect([(await ask({}, admin)).status, (await ask({}, viewer)).status, (await ask({}, g.c.members.B.owner)).status]).toEqual([200, 403, 404])
  // the repository of A is not there in another organisation
  expect((await ask({}, g.c.members.B.owner, g.c.orgB.id)).status).toBe(404)
  await flag(false)
  const off = await ask()
  expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  await flag(true)
  await g.w.t.admin`update repositories set removed_at = now() where id = ${g.repositoryId}`
  const gone = await ask()
  expect([gone.status, gone.body.error.details.reason]).toEqual([409, 'repository_removed'])
  await g.w.t.admin`update repositories set removed_at = null where id = ${g.repositoryId}`
  expect((await ask()).status).toBe(200)
})
