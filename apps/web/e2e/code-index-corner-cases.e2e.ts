/**
 * WIS-1 (#2363): repositories that are not as others are, with a real machine that reads them (docs/cloud/code-index-on-the-platform.md): one without a commit, one that
 * is renamed, one whose default branch becomes another one, one with Git LFS, and one that leaves the connection. It asks the API; the page is in
 * code-index-on-the-platform.e2e.ts. It needs runner containers (`NEXGILE_DEV_RUNNERS=provider`).
 */
import type { HostedCodeAnswer, HostedCodeIndex } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'

const FLAG = 'cloud.platform_code_index'
/** The first machine of an organisation has to be made and started; a change that nobody pushed is looked at two minutes later, and a build waits for two after the last one. */
const BUILT = 420_000

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  await setFlag(FLAG, '--allow-org', org.slug)
})
test.afterEach(({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

test('without a commit, renamed, with another default branch, with Git LFS, and gone from the connection', async ({ page, org, fakeGithub }) => {
  test.setTimeout(1_500_000)
  const { githubInstallationId, installationId, repositories: [hello] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const api = platformClient(page.request)
  const lines = async () => (await api.call('codeIndex.list', { params: { orgId: org.id }, query: {} })).items
  const line = async (name: string) => (await lines()).find((one) => one.fullName === name)
  const until = async (name: string, is: (one: HostedCodeIndex) => boolean) => {
    let last: HostedCodeIndex | undefined
    await expect.poll(async () => ((last = await line(name)) ? is(last) : false), { timeout: BUILT, intervals: [2_000], message: `${name}: ${JSON.stringify(last)}` }).toBe(true).catch(async (error: Error) => {
      throw new Error(`${error.message}\n${JSON.stringify(await line(name))}`)
    })
    return last!
  }
  /** `<name of the repository>:<path>`, the name as it stands in the address of the line. */
  const found = async (query: string) =>
    ((await api.call('codeIndex.search', { params: { orgId: org.id }, body: { of: 'words', query } })) as Extract<HostedCodeAnswer, { of: 'words' }>).passages
      .map((one) => `${/\/([^/]+\/[^/]+)\/blob\//.exec(one.url ?? '')?.[1]}:${one.path}`)
  const at = (commit: string) => (one: HostedCodeIndex) => one.state === 'ready' && one.index?.commit === commit

  const bare = await fakeGithub.createEmptyRepository(hello!.fullName, `quiet-${Date.now().toString(36)}`)
  await api.call('repositories.sync', { params: { orgId: org.id }, body: { installationId } })
  const empty = await until(bare, (one) => one.state === 'failed')
  expect(empty).toMatchObject({ error: 'empty', index: null })
  await until(hello!.fullName, (one) => one.state === 'ready')

  // Its first push: at once, without the two minutes
  const first = await fakeGithub.pushCommit(bare, { 'src/wombat.ts': 'export function digTheBurrow(depth: number) {\n  return depth * 2\n}\n' }, 'Dig')
  await fakeGithub.sendWebhook('push', undefined, { repo: bare })
  expect((await until(bare, at(first))).index).toMatchObject({ files: 1, filesTotal: 1, hasGraph: true })
  expect(await found('dig the burrow')).toContain(`${bare}:src/wombat.ts`)

  // Another name: the same index, said with the new name, and nothing is built for it
  const renamed = `${bare}-now`
  await fakeGithub.renameRepository(bare, renamed)
  await expect.poll(async () => (await lines()).map((one) => one.fullName), { timeout: 60_000 }).toContain(renamed)
  expect(await found('dig the burrow')).toContain(`${renamed}:src/wombat.ts`)
  expect((await line(renamed))!.index!.commit).toBe(first)

  // Another default branch: nobody pushed, and the index follows it
  const trunk = await fakeGithub.pushCommit(renamed, { 'src/wombat.ts': null, 'src/platypus.ts': 'export function layTheEgg(count: number) {\n  return count + 1\n}\n' }, 'Platypus')
  await fakeGithub.pointRef(renamed, 'refs/heads/trunk', trunk)
  await fakeGithub.pointRef(renamed, 'refs/heads/main', first)
  await fakeGithub.setDefaultBranch(renamed, 'trunk')
  await until(renamed, at(trunk))
  expect(await found('lay the egg')).toContain(`${renamed}:src/platypus.ts`)
  expect((await found('dig the burrow')).filter((one) => one.startsWith(renamed))).toEqual([])

  // Git LFS: what lies there is a pointer, and is no code; the rest of the repository is read as ever
  const oid = 'a'.repeat(64)
  const large = await fakeGithub.pushCommit(renamed, {
    '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n',
    'assets/model.bin': `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 734003200\n`,
    'src/echidna.ts': 'export function rollIntoABall() {\n  return true\n}\n',
  }, 'A large file')
  await fakeGithub.sendWebhook('push', undefined, { repo: renamed })
  await until(renamed, at(large))
  expect(await found('roll into a ball')).toContain(`${renamed}:src/echidna.ts`)
  expect((await found('model bin')).filter((one) => one.endsWith('model.bin'))).toEqual([])

  // Gone from the connection: no line and no answer
  await fakeGithub.sendWebhook('installation_repositories.removed', {
    action: 'removed', installation: { id: githubInstallationId }, repository_selection: 'selected', repositories_added: [], sender: { login: 'acme-owner' },
    repositories_removed: [{ id: await fakeGithub.repositoryNumber(renamed), full_name: renamed, name: renamed.split('/')[1], private: true }],
  })
  await expect.poll(async () => (await lines()).map((one) => one.fullName), { timeout: 60_000 }).toEqual([hello!.fullName])
  expect(await found('roll into a ball')).toEqual([])
})
