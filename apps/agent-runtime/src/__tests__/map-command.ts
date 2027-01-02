/** `nexgile-agents map draft` as somebody has it: built, and started in Node.js, beside the command `draft-map` of this program. */
import { expect } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { BusinessMap } from '@nexgile/agent-ontology/entry'
import { main } from '../main.ts'

export interface MapCommand {
  /** The folder of a package that `init` has written. */
  folder: string
  /** The built file, for a test that starts it at a terminal. */
  program: string
  call(args: string[], env: Record<string, string>): Promise<{ exit: number; out: string; error: string }>
  /** Every file of the package with its content, also what stands beside the map. */
  files(): Record<string, string>
  remove(): void
}

export async function buildMapCommand(): Promise<MapCommand> {
  const root = mkdtempSync(join(tmpdir(), 'map command '))
  const built = Bun.spawnSync(['bun', resolve(import.meta.dir, '../../../../packages/adk/scripts/build.ts'), join(root, 'bin')])
  if (!built.success) throw new Error(built.stderr.toString())
  const program = built.stdout.toString().trim()
  const folder = join(root, 'shop')
  const call: MapCommand['call'] = async (args, env) => {
    const { stdout, stderr, exited } = Bun.spawn(['node', program, ...args], { cwd: root, env: { PATH: process.env.PATH!, HOME: root, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, error, exit] = await Promise.all([new Response(stdout).text(), new Response(stderr).text(), exited])
    return { exit, out, error }
  }
  expect((await call(['init', folder], {})).exit).toBe(0)
  return {
    folder,
    program,
    call,
    files: () => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).sort().map((path) => [path.slice(folder.length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8')])),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

/** Every entry as text, without the moment when it was read. */
export const entriesOf = ({ entries }: BusinessMap): string[] => entries.map(({ kind, content, open }) => JSON.stringify([kind, content, open ?? []], (key, value: unknown) => (key === 'read_at' ? undefined : value))).sort()

/** The same database gives the same drafts, whichever program and driver reads it. Gives their number. */
export async function expectSameDrafts(command: MapCommand, url: string): Promise<number> {
  const out = join(command.folder, '../map.json')
  const said: string[] = []
  const code = await main(['draft-map', '--database', 'ORDERS', '--name', 'orders', '--tables', '*', '--example-values', '--out', out], { out: (text) => said.push(text), err: (text) => said.push(text) }, { ORDERS: url })
  if (code !== 0) throw new Error(said.join('\n'))
  const { exit, error } = await command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS', '--name', 'orders', '--choose', '*', '--example-values'], { ORDERS: url })
  expect({ exit, error }).toEqual({ exit: 0, error: expect.stringMatching(/^\d+ new drafts, 0 changed, 0 as before\./m) })
  const ours = entriesOf(JSON.parse(command.files()['.nexgile-map.json']!) as BusinessMap)
  expect(ours).toEqual(entriesOf(JSON.parse(readFileSync(out, 'utf8')) as BusinessMap))
  return ours.length
}

/** Reads it again: no file changes, and the password is in none of them. */
export async function expectNothingNew(command: MapCommand, url: string): Promise<void> {
  const before = command.files()
  const { exit, out, error } = await command.call(['map', 'draft', command.folder, '--from-sql', 'ORDERS', '--name', 'orders', '--choose', '*', '--example-values'], { ORDERS: url })
  expect({ exit, out, error }).toEqual({ exit: 0, out: '', error: expect.stringMatching(/^0 new drafts, 0 changed, \d+ as before\./m) })
  expect(command.files()).toEqual(before)
  expect(Object.values(before).join('\n') + error).not.toContain(new URL(url).password)
}
