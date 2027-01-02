/** LST (#2305): a repository's main branch has another name now: the tasks of its projects that start at something that happens to it go on. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject } from '@nexgile/shared/projects'
import { followRenamedDefaultBranch } from './threads-background'

const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let dir: string
let root: string
let tasksFile: string

beforeAll(() => { savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null })
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'renamed-branch-tasks-')))
  root = join(dir, 'workspace')
  tasksFile = join(root, 'automations.json')
  for (const folder of [root, CONFIG_DIR, join(dir, 'shop', 'web'), join(dir, 'shopping')]) mkdirSync(folder, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: 'ws-renamed', name: 'Renamed', slug: 'renamed', rootPath: root, createdAt: 1 }], activeWorkspaceId: 'ws-renamed' }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const SINCE = '2027-01-02T09:00:00.000Z'
const task = (id: string, projectId: string | undefined, filters: unknown, event = 'push') => ({
  id, name: id, ...(projectId ? { projectId } : {}), prompt: 'Look', githubTriggerSince: SINCE, githubTrigger: { event, filters, requireWriteAccess: true },
})
const filtersOf = (): Record<string, unknown> => Object.fromEntries(
  (JSON.parse(readFileSync(tasksFile, 'utf-8')).automations.SchedulerTick as Array<ReturnType<typeof task>>).map(({ id, githubTrigger }) => [id, githubTrigger.filters]),
)

it('only whole names of that branch follow, in the projects of that checkout, and everything else in the file stays', async () => {
  const [shop, web, other] = [['shop', 'shop'], ['web', 'shop/web'], ['other', 'shopping']].map(([name, folder]) => createProject(root, { name: name!, workingDirectory: join(dir, folder!) }))
  const branch = (op: string, value: string, field = 'branch') => [{ field, op, value }]
  const tasks = [
    task('equals', shop!.id, branch('equals', ' Master ')),
    { ...task('off', web!.id, branch('not_one_of', 'release, master, main', 'base'), 'pr_opened'), enabled: false },
    task('pattern', shop!.id, branch('regex', '^master$')),
    task('title', shop!.id, [{ field: 'title', op: 'equals', value: 'master' }], 'pr_opened'),
    task('elsewhere', other!.id, branch('equals', 'master')),
    task('no-project', undefined, branch('equals', 'master')),
    { id: 'clock', name: 'clock', projectId: shop!.id, cron: '0 9 * * *', prompt: 'master', githubTrigger: { event: 'from a later version', filters: branch('equals', 'master') } },
  ]
  const before = { version: 2, later: { kept: true }, automations: { SchedulerTick: tasks, SessionStart: [{ id: 'x' }] } }
  writeFileSync(tasksFile, JSON.stringify(before))
  await followRenamedDefaultBranch({ checkout: join(dir, 'shop'), was: 'master', now: 'main' })
  const after = JSON.parse(readFileSync(tasksFile, 'utf-8')) as typeof before
  expect(filtersOf()).toMatchObject({ equals: branch('equals', 'main'), off: branch('not_one_of', 'release, main', 'base') })
  // since when they listen stays, and so does all the rest
  expect(after).toEqual({ ...before, automations: { ...before.automations, SchedulerTick: tasks.map((one, i) => (i < 2 ? after.automations.SchedulerTick[i]! : one)) } })
  expect(after.automations.SchedulerTick[0]).toMatchObject({ githubTriggerSince: SINCE })
})

it('a workspace without tasks gets no file, and one whose file cannot be read keeps it as it is', async () => {
  createProject(root, { name: 'shop', workingDirectory: join(dir, 'shop') })
  const renamed = { checkout: join(dir, 'shop'), was: 'master', now: 'main' }
  await followRenamedDefaultBranch(renamed)
  expect(existsSync(tasksFile)).toBe(false)
  writeFileSync(tasksFile, '{ half')
  await expect(followRenamedDefaultBranch(renamed)).rejects.toThrow('automations.json could not be read')
  expect(readFileSync(tasksFile, 'utf-8')).toBe('{ half')
})
