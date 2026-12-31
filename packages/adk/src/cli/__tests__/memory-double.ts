/** The memory service of the guide (docs/agents/own-memory-service.md) as a program of its own, also with a mistake put into it. */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Made up. */
export const MEMORY_KEY = 'a-made-up-key-of-a-memory'
export const MEMORY_EXAMPLES = resolve(import.meta.dir, '../../../examples/memory-service')
export const EXAMPLE_IN_TYPESCRIPT = readFileSync(join(MEMORY_EXAMPLES, 'memory-service.ts'), 'utf8')
export const EXAMPLE_IN_PYTHON = readFileSync(join(MEMORY_EXAMPLES, 'memory_service.py'), 'utf8')

/** Another text in the place of one that stands there once. */
export type Change = readonly [before: string, after: string]
export function changed(text: string, ...changes: readonly Change[]): string {
  for (const [before, after] of changes) {
    if (text.split(before).length !== 2) throw new Error(`This stands in the example ${text.split(before).length - 1} times: ${before}`)
    text = text.replace(before, () => after)
  }
  return text
}

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })

export interface OwnMemory {
  address: string
  /** Everything that it keeps now. */
  kept(): unknown[]
  close(): void
}

/** Starts it as its page says, in an empty folder. */
export async function startMemory(text: string, language: 'typescript' | 'python' = 'typescript'): Promise<OwnMemory> {
  const folder = mkdtempSync(join(tmpdir(), 'own-memory-'))
  const [command, name] = language === 'python' ? (['python3', 'memory_service.py'] as const) : (['node', 'memory-service.ts'] as const)
  writeFileSync(join(folder, name), text)
  const port = await freePort()
  const child = spawn(command, [name], { cwd: folder, env: { PATH: process.env.PATH, MEMORY_KEY, PORT: String(port), ...(language === 'typescript' && { NODE_NO_WARNINGS: '1' }) }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const output of [child.stdout, child.stderr]) output.setEncoding('utf8').on('data', (more: string) => (said += more))
  const address = `http://127.0.0.1:${port}`
  const close = (): void => {
    child.kill()
    rmSync(folder, { recursive: true, force: true })
  }
  for (let tries = 0; tries < 200; tries++) {
    if (child.exitCode !== null) break
    if (await fetch(address).then(() => true, () => false)) return { address, close, kept: () => (existsSync(join(folder, 'memory.json')) ? Object.values(JSON.parse(readFileSync(join(folder, 'memory.json'), 'utf8')) as object) : []) }
    await new Promise((done) => setTimeout(done, 50))
  }
  close()
  throw new Error(`The memory service does not listen:\n${said}`)
}

/** Mistakes that somebody could make, each with what the check says about it: the ids of the lines that are wrong. */
export const MISTAKES: ReadonlyArray<{ name: string; changes: readonly Change[]; wrong: string[] }> = [
  { name: 'takes any key', changes: [[`  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(\`Bearer \${MEMORY_KEY}\`))) return [401]\n`, '']], wrong: ['wrong_key', 'no_key'] },
  { name: 'looks at the key only when something is changed', changes: [['  if (!timingSafeEqual(', "  if (request.method !== 'GET' && !timingSafeEqual("]], wrong: ['wrong_key', 'no_key'] },
  { name: 'does the work before it says that the key is wrong', changes: [["  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(`Bearer ${MEMORY_KEY}`))) return [401]\n", ''], ['  return call({ area, id, query, body: text === \'\' ? {} : JSON.parse(text) })', '  const done = call({ area, id, query, body: text === \'\' ? {} : JSON.parse(text) })\n  return request.headers.authorization === `Bearer ${MEMORY_KEY}` ? done : [401]']], wrong: ['wrong_key', 'no_key'] },
  { name: 'shows everybody the list of everybody', changes: [["within(area, query.get('owner'), query.get('memory'))", 'within(area)']], wrong: ['owners'] },
  { name: 'finds in the entries of every owner', changes: [['within(area, owner, memory).map(', 'within(area).map(']], wrong: ['owners'] },
  { name: 'does not hold two areas apart', changes: [['one.area === area && (!owner', '(!owner']], wrong: ['areas'] },
  { name: 'shows an entry of one area in another one', changes: [["if (id) return one?.area === area ? [200, one] : [404]", 'if (id) return one ? [200, one] : [404]']], wrong: ['areas'] },
  { name: 'takes blanks out of a text', changes: [['entries.set(id, { id, area, key, owner, memory, text, until })', "entries.set(id, { id, area, key, owner, memory, text: text.replace(/\\s+/g, ' '), until })"]], wrong: ['text'] },
  { name: 'cuts a long text', changes: [['entries.set(id, { id, area, key, owner, memory, text, until })', 'entries.set(id, { id, area, key, owner, memory, text: text.slice(0, 1_000), until })']], wrong: ['text'] },
  { name: 'keeps an entry twice that was sent twice', changes: [['within(area, owner).find((one) => one.key === key)?.id ?? randomUUID()', 'randomUUID()']], wrong: ['twice'] },
  { name: 'does not change the text', changes: [['{ ...one, text, until }', '{ ...one, until }']], wrong: ['change'] },
  { name: 'says that it has deleted, and keeps it', changes: [["    entries.delete(id)\n    save()\n    return [204]\n  },\n  // forget", '    return [204]\n  },\n  // forget']], wrong: ['delete'] },
  { name: 'answers 500 for what is not there', changes: [["if (id) return one?.area === area ? [200, one] : [404]", 'if (id) return one?.area === area ? [200, one] : [500]']], wrong: ['read'] },
  { name: 'forgets only one entry of an owner', changes: [['of within(area, owner)) entries.delete', 'of within(area, owner).slice(0, 1)) entries.delete']], wrong: ['forget'] },
  { name: 'forgets every owner with the one', changes: [['of within(area, owner)) entries.delete', 'of within(area)) entries.delete']], wrong: ['forget'] },
  { name: 'does not say that there are more pages', changes: [['next: from + PAGE < all.length ? String(from + PAGE) : null', 'next: null']], wrong: ['pages'] },
  { name: 'gives the same page again and again', changes: [["Number(query.get('after') ?? 0)", '0']], wrong: ['pages'] },
  { name: 'gives more than it was asked for', changes: [['.slice(0, most)', '']], wrong: ['find'] },
  { name: 'calls a field otherwise', changes: [['return [201, { id }]', 'return [201, { entry_id: id }]']], wrong: ['write'] },
  { name: 'answers 404 for the list of somebody of whom nothing is there', changes: [["    return [200, { entries: all.slice(from, from + PAGE)", "    if (all.length === 0) return [404]\n    return [200, { entries: all.slice(from, from + PAGE)"]], wrong: ['list'] },
  { name: 'needs three seconds for each answer', changes: [['  answer(request).catch(', '  new Promise((done) => setTimeout(done, 3_000)).then(() => answer(request)).catch(']], wrong: ['time'] },
]
