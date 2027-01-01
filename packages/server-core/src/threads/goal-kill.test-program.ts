/** A program that works for a goal day after day, until `goal-kill.test.ts` kills it: `bun goal-kill.test-program.ts <folder>`. */
import { appendFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { addTrustedFolder } from '@nexgile/shared/config'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { updateThreads } from '@nexgile/shared/threads'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { readGoal } from './goal-store'
import { World } from './goal-world.test-support'

const dir = process.argv[2]!
const lock = join(dir, 'shop', '.git', 'index.lock')
// Of a commit of this test, which nobody else makes
if (existsSync(lock)) rmSync(lock)

const world = new World(dir)
addTrustedFolder(world.folder)
const known = loadWorkspaceProjects(world.root)[0]
if (known) {
  world.slug = known.config.slug
  world.projectId = known.config.id
} else world.project()

const before = readGoal(world.root, world.slug)
world.time = before?.rounds.length ? Date.parse(before.rounds.at(-1)!.at) : world.time
world.script = async (text, tools) => {
  const round = /Round (\d+) of the goal/.exec(text)?.[1]
  if (!round) return ''
  appendFileSync(join(dir, 'asked.log'), `${round}\n`)
  await tools.startThread({ title: `Work ${round}`, task: 'One part less.' })
  await Bun.sleep(10)
  return `Round ${round} begins one piece of work.`
}

/** What a person merges, as often as this program is killed. */
const mergeOne = (): void => {
  const works = world.threads.filter(thread => thread.goal && thread.pr?.state !== 'merged')
  for (const { id, title } of works) {
    const number = Number(title.split(' ')[1])
    if (!world.git('log', '--format=%B').includes(threadTrailer(world.projectId, id))) {
      world.write({ 'time.txt': `${(90 * 0.9 ** number).toFixed(6)}\n` })
      world.commit(`${title} (#${number})\n\n${threadTrailer(world.projectId, id)}`)
    }
    updateThreads(world.root, world.slug, threads => {
      const one = threads.find(thread => thread.id === id)!
      one.running = undefined
      one.pr = { number, url: `https://git.example.test/shop/pull/${number}`, repo: 'team/shop', state: 'merged', checks: 'passing', review: 'none', at: new Date(world.time).toISOString() }
    })
  }
}

process.stdout.write('ready\n')
if (known && before) await world.again()
else await world.set({ target: 0, weeklyUsd: 1_000 })
for (;;) {
  mergeOne()
  await world.days(1)
}
