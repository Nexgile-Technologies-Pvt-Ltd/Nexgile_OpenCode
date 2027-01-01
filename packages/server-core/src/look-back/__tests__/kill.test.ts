/** WIS-6: a program that takes proposals over is killed with SIGKILL at a random place, again and again: what was decided stands there once, what was taken back does not. */
import { expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readEnvironment } from '@nexgile/shared/environments'
import { readWorkspaceLook } from '@nexgile/shared/look-back/node'
import { createProject, loadProject } from '@nexgile/shared/projects'
import { LookBack } from '../look-back'

/** `LOOK_KILLS=30` for the long run by hand. */
const KILLS = Number(process.env.LOOK_KILLS) || 6

it(`${KILLS} kills at a random place: each decision is there once, or not at all`, async () => {
  const [root, folder] = ['ws', 'code'].map(name => mkdtempSync(join(tmpdir(), `look-kill-${name}-`))) as [string, string]
  const told = join(root, 'told.txt')
  writeFileSync(told, '')
  try {
    const { slug } = createProject(root, { name: 'Shop' })
    let [taken, back] = [0, 0]
    for (let kill = 0; kill < KILLS; kill++) {
      const program = Bun.spawn([process.execPath, join(import.meta.dir, 'kill.test-program.ts'), root, folder, told], { stdout: 'pipe', stderr: 'pipe' })
      await program.stdout.getReader().read()
      await Promise.race([Bun.sleep(20 + Math.random() * 300), program.exited])
      const ended = program.exitCode
      program.kill('SIGKILL')
      await program.exited
      if (ended !== null) throw new Error(`It ended by itself: ${await new Response(program.stderr).text()}`)

      // The next program finishes what this one began
      const next = new LookBack({ chat: async () => null, chats: () => [], thread: () => null, model: () => null, changed: () => {}, place: () => ({ workspaceRoot: root }) })
      next.state({ id: 'ws', rootPath: root }, { id: 'mia', isOwner: true })
      const { decisions } = readWorkspaceLook(root)
      expect(decisions.filter(({ state }) => state === 'doing' || state === 'undoing')).toEqual([])
      const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
      const steering = join(folder, '.nexgile', 'steering')
      const places = {
        instructions: loadProject(root, slug)!.config.details ?? '',
        memory: read(join(root, 'projects', slug, 'MEMORY.md')),
        rule: existsSync(steering) ? readdirSync(steering).map(name => read(join(steering, name))).join('\n') : '',
        skill: existsSync(join(root, 'skills')) ? readdirSync(join(root, 'skills')).map(name => read(join(root, 'skills', name, 'SKILL.md'))).join('\n') : '',
        environment: read(join(folder, '.nexgile', 'environment.yaml')),
      }
      expect(readEnvironment({ '.nexgile/environment.yaml': places.environment }).problems).toEqual([])
      for (const { proposal, state } of decisions) {
        const words = proposal.packages?.[0] ?? proposal.text
        expect([words, places[proposal.kind as keyof typeof places].split(words).length - 1]).toEqual([words, state === 'done' ? 1 : 0])
      }
      const count = (text: string, sign: RegExp) => text.match(sign)?.length ?? 0
      const stands = count(places.instructions, /tool-/g) + count(places.memory, /part-/g) + count(places.rule, /Names begin/g) + count(places.skill, /^name:/gm) + count(places.environment, /- lib/g)
      taken = decisions.filter(({ state }) => state === 'done').length
      back = decisions.length - taken
      expect(stands).toBe(taken)
    }
    const keys = readFileSync(told, 'utf8').split('\n').filter(Boolean)
    expect(new Set(keys).size).toBe(keys.length)
    console.info(`  ${KILLS} kills: ${taken} taken over, ${back} taken back`)
    expect(taken + back).toBeGreaterThan(KILLS)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(folder, { recursive: true, force: true })
  }
}, 120_000)
