/** WIS-7: a program that changes notes is killed with SIGKILL at a random place, again and again: no note is lost, none stands there twice, and each change can still be told. */
import { expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatProjectMemoryHeading } from '@nexgile/shared/memory'
import { workstreamPlace } from '@nexgile/shared/memory/tidy'
import { appendProjectMemoryEntry, createProject, loadProject } from '@nexgile/shared/projects'
import { MemoryTidy } from '../tidy'

/** `TIDY_KILLS=30` for the long run by hand. */
const KILLS = Number(process.env.TIDY_KILLS) || 6
const TOOLS = [['Jest', 'Vitest'], ['ESLint', 'Biome'], ['Webpack', 'Vite']] as const
const PORTS = [['mail', 4101], ['search', 4102], ['print', 4103], ['admin', 4104]] as const

it(`${KILLS} kills at a random place: every note is there once, or its change says where it is`, async () => {
  const root = mkdtempSync(join(tmpdir(), 'tidy-kill-'))
  try {
    const { slug } = createProject(root, { name: 'Shop' })
    const place = workstreamPlace(root, loadProject(root, slug)!)
    const write = (text: string, day: number) => appendProjectMemoryEntry(root, slug, formatProjectMemoryHeading(new Date(Date.UTC(2026, 5, day)), 'A chat', 'decision'), text)
    const pairs = [
      ...TOOLS.map(([before, after]) => [`We use ${before} here.`, `We use ${after} here.`]),
      ...PORTS.map(([name, port]) => [`The ${name} service of the shop listens on port ${port}.`, `The shop's ${name} service listens on port ${port}, always.`]),
    ]
    const alone = Array.from({ length: 20 }, (_, index) => `Hall ${index} keeps the parcels of district ${100 + index * 7}.`)
    pairs.forEach(([first], index) => write(first!, index + 1))
    alone.forEach(text => write(text, 12))
    pairs.forEach(([, second], index) => write(second!, index + 15))
    const count = (text: string) => place.read().filter(({ note }) => note.text === text).length

    let changes = 0
    for (let kill = 0; kill < KILLS; kill++) {
      const program = Bun.spawn([process.execPath, join(import.meta.dir, 'tidy-kill.test-program.ts'), root], { stdout: 'pipe', stderr: 'pipe' })
      await program.stdout.getReader().read()
      await Promise.race([Bun.sleep(20 + Math.random() * 300), program.exited])
      const ended = program.exitCode
      program.kill('SIGKILL')
      await program.exited
      if (ended !== null) throw new Error(`It ended by itself: ${await new Response(program.stderr).text()}`)

      // The next program finishes what this one began
      const view = new MemoryTidy({ changed: () => {} }).view(place)
      changes = view.changes.length
      const done = view.changes.filter(({ undone }) => !undone)
      expect(alone.filter(text => count(text) !== 1)).toEqual([])
      for (const [first, second] of pairs) {
        const by = done.filter(({ out }) => out.includes(first!))
        expect([first, by.length <= 1]).toEqual([first, true])
        const joined = `Joined: ${second}`
        const want = by.length === 0 ? [1, 1, 0] : by[0]!.put ? [0, 0, 1] : [0, 1, 0]
        expect([first, count(first!), count(second!), count(joined)]).toEqual([first, ...want])
      }
    }
    console.info(`  ${KILLS} kills: ${changes} changes`)
    expect(changes).toBeGreaterThan(KILLS)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 120_000)
