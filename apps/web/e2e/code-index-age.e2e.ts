/**
 * WIS-1 (#2363): how old the index of a repository with 12,000 files is after a push, with a real machine: from the push until a question finds what was pushed. It must
 * be under five minutes, of which up to two are the pause between two builds of one repository. The graph of so many files does not fit into the machine that every
 * organisation begins with, so this shows too that the machine becomes a larger one. `CODE_INDEX_PUSHES=<n>` pushes more often, for a number that means more
 * (one push takes about a minute and a half). It needs runner containers (`NEXGILE_DEV_RUNNERS=provider`).
 */
import type { HostedCodeAnswer } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'

const FLAG = 'cloud.platform_code_index'
const FILES = 12_000
const PUSHES = Number(process.env.CODE_INDEX_PUSHES ?? 1)
const OLDEST_MS = 5 * 60_000
const GRAPH_MS = 20 * 60_000

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  await setFlag(FLAG, '--allow-org', org.slug)
})
test.afterEach(({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

test('12,000 files: a push is found within five minutes', async ({ page, org, fakeGithub }) => {
  test.setTimeout(600_000 + GRAPH_MS + PUSHES * OLDEST_MS)
  const { repositories: [repo] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const api = platformClient(page.request)
  const line = async () => (await api.call('codeIndex.list', { params: { orgId: org.id }, query: {} })).items[0]
  const found = async (query: string) =>
    ((await api.call('codeIndex.search', { params: { orgId: org.id }, body: { of: 'words', query } })) as Extract<HostedCodeAnswer, { of: 'words' }>).passages.map((one) => one.path)
  const push = async (files: Record<string, string>, message: string) => {
    const commit = await fakeGithub.pushCommit(repo!.fullName, files, message)
    const at = Date.now()
    await fakeGithub.sendWebhook('push', undefined, { repo: repo!.fullName })
    return { commit, at }
  }
  const many = Object.fromEntries(Array.from({ length: FILES }, (_, n) => {
    const calls = Array.from({ length: 6 }, (_, i) => `  const part${i} = step${(n * 7 + i * 131) % FILES}(input + ${i})`)
    return [`src/part${n % 150}/step${n}.ts`, `import { step${(n * 7) % FILES} } from '../part${((n * 7) % FILES) % 150}/step${(n * 7) % FILES}'\n\n/** Step ${n} of the made-up work. */\nexport function step${n}(input: number): number {\n${calls.join('\n')}\n  return part0 + part5\n}\n`]
  }))
  const first = await push(many, 'Twelve thousand files')
  await expect.poll(async () => (await line())?.index?.commit, { timeout: 600_000, intervals: [2_000] }).toBe(first.commit)
  const { index } = (await line())!
  expect(index!.files).toBeGreaterThan(FILES)
  const at = Date.now()
  await expect.poll(async () => (await line())?.index?.hasGraph, { timeout: GRAPH_MS, intervals: [2_000] }).toBe(true)
  const { callers } = (await api.call('codeIndex.search', { params: { orgId: org.id }, body: { of: 'callers', query: 'step7' } })) as Extract<HostedCodeAnswer, { of: 'callers' }>
  expect(JSON.stringify(callers)).toContain('src/part1/step1.ts')
  console.log(`[code-index-age] the graph after ${Math.round((Date.now() - at) / 1000)} s more`)

  const ages: number[] = []
  for (let n = 1; n <= PUSHES; n++) {
    const { at } = await push({ [`src/part1/wombat${n}.ts`]: `export function digTheBurrow${n}(depth: number) {\n  return depth * ${n}\n}\n` }, `Burrow ${n}`)
    await expect.poll(() => found(`digTheBurrow${n}`), { timeout: OLDEST_MS, intervals: [1_000] }).toContain(`src/part1/wombat${n}.ts`)
    ages.push(Math.round((Date.now() - at) / 1000))
  }
  console.log(`[code-index-age] ${index!.files} files, ${(index!.bytes / 1024 / 1024).toFixed(1)} MB; found after ${ages.join(', ')} s`)
})
