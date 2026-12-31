/** AUT-7: a program that works for a goal is killed with SIGKILL at a random place, again and again: every round is there once, and nothing is begun twice. */
import { expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex } from '@nexgile/shared/threads'
import { readGoal } from './goal-store'

/** `GOAL_KILLS=30` for the long run by hand. */
const KILLS = Number(process.env.GOAL_KILLS) || 6

it(`${KILLS} kills at a random place: no round is lost or done twice, no thread is started twice, and no file is half written`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'goal-kill-'))
  const root = join(dir, 'workspace')
  const start = () => Bun.spawn([process.execPath, join(import.meta.dir, 'goal-kill.test-program.ts'), dir], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, NEXGILE_CONFIG_DIR: join(dir, 'config') } })
  const goal = () => {
    const [project] = loadWorkspaceProjects(root)
    return project ? readGoal(root, project.config.slug) : null
  }
  try {
    const seen: number[] = []
    for (let kill = 0; kill <= KILLS; kill++) {
      const program = start()
      await program.stdout.getReader().read()
      const before = goal()?.rounds.length ?? 0
      // The last one goes on until two more rounds are done
      if (kill < KILLS) await Promise.race([Bun.sleep(Math.random() * 1_500), program.exited])
      else for (let i = 0; i < 400 && (goal()?.rounds.length ?? 0) < before + 3; i++) await Bun.sleep(25)
      const ended = program.exitCode
      program.kill('SIGKILL')
      await program.exited
      if (ended !== null) throw new Error(`It ended by itself: ${await new Response(program.stderr).text()}`)
      seen.push(goal()?.rounds.length ?? 0)
    }
    const { slug } = loadWorkspaceProjects(root)[0]!.config
    const file = goal()!
    const { threads } = readThreadsIndex(root, slug)
    const chat = readProjectChat(root, slug)
    console.info(`  ${KILLS} kills: ${file.rounds.length} rounds, after each kill ${seen.join(', ')}`)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(file.rounds.map(({ n }) => n)).toEqual(file.rounds.map((_, index) => index + 1))
    // Each round but the one under way came to its end, with one piece of work
    const done = file.rounds.slice(0, -1)
    expect(done.filter(({ doneAt }) => !doneAt)).toEqual([])
    expect(done.filter(({ state }) => state !== 'done')).toEqual([])
    const titles = threads.map(({ title }) => title)
    expect(new Set(titles).size).toBe(titles.length)
    expect(titles.filter(title => done.some(({ n }) => title === `Work ${n}`)).length).toBe(done.length)
    expect(file.tries.map(({ title }) => title)).toEqual(expect.arrayContaining(done.map(({ n }) => `Work ${n}`)))
    expect(file.tries).toHaveLength(threads.length)
    // Measured once at each commit, and each piece of work has its verdict
    const commits = file.values.map(({ commit }) => commit)
    expect(new Set(commits).size).toBe(commits.length)
    expect(file.tries.slice(0, -2).filter(({ verdict }) => verdict !== 'better')).toEqual([])
    // One report for each round
    const reports = chat.flatMap(entry => (entry.kind === 'coordinator_message' && entry.aboutGoal ? [entry.aboutGoal.round] : []))
    expect(new Set(reports).size).toBe(reports.length)
    expect(chat.filter(entry => entry.kind === 'event' && entry.event === 'goal').map(entry => (entry as { goal?: { what: string } }).goal!.what)).toEqual(['set'])
    // Nobody was asked again once something had begun
    const asked = readFileSync(join(dir, 'asked.log'), 'utf8').trim().split('\n')
    expect(asked.length - new Set(asked).size).toBeLessThanOrEqual(KILLS)
    const worktrees = Bun.spawnSync(['git', 'worktree', 'list'], { cwd: join(dir, 'shop') }).stdout.toString().trim().split('\n')
    expect(worktrees.length).toBeLessThanOrEqual(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20_000 + KILLS * 5_000)
