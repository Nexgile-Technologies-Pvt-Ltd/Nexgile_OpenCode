/**
 * What the process that reads packages loads for a task (`child.ts`). Somebody waits for its start, and a single import of everything that programs
 * of the platform say to each other took 0.3 of 1.2 seconds, all ready systems and the rules of access another 0.4 (WLK, #2231).
 */
import { expect, test } from 'bun:test'
import { dirname, isAbsolute } from 'node:path'

const HEAVY = { 'every schema of the platform': /\/platform-client\/src\/index\.ts$/, 'the ready systems': /\/agent-connectors\//, 'the rules of access': /cedar-wasm/ }

const transpiler = new Bun.Transpiler({ loader: 'ts' })
/** The file, with `/` between its folders on every system. */
const at = (path: string, from: string): string => Bun.resolveSync(path, from).replaceAll('\\', '/')
/** Everything that this file loads when it starts, with the file that asks for it. An import that comes later (`await import`) is none of it. */
async function loadedBy(root: string): Promise<Map<string, string>> {
  const seen = new Map([[root, '']])
  for (const [file] of seen) {
    if (!file.endsWith('.ts')) continue
    for (const { path, kind } of transpiler.scanImports(await Bun.file(file).text())) {
      if (kind === 'dynamic-import') continue
      const found = at(path, dirname(file))
      if (isAbsolute(found) && !seen.has(found)) seen.set(found, file)
    }
  }
  return seen
}
const heavyIn = (loaded: ReadonlyMap<string, string>) => Object.entries(HEAVY).flatMap(([what, name]) => {
  const one = [...loaded].find(([file]) => name.test(file))
  return one ? [`${what}, for ${one[1].slice(one[1].indexOf('/apps/') + 1)}`] : []
})

test('its start and a comparison of two versions load nothing heavy', async () => {
  for (const file of ['../child.ts', '../../comparison/compare.ts']) {
    const loaded = await loadedBy(at(file, import.meta.dir))
    expect([file, loaded.size > 1, heavyIn(loaded)]).toEqual([file, true, []])
  }
})

test('no task loads every schema of the platform for the sake of one limit', async () => {
  for (const file of ['../tasks.ts', '../../releases/tasks.ts', '../../tests/tasks.ts']) {
    const loaded = await loadedBy(at(file, import.meta.dir))
    expect([file, loaded.size > 100, heavyIn(loaded).filter((one) => one.startsWith('every schema'))]).toEqual([file, true, []])
  }
})

test('a thread that reads files one by one starts without the other tasks: whoever opens the list of agents first after a start waits for it', async () => {
  const loaded = await loadedBy(at('../worker.ts', import.meta.dir))
  expect(loaded.size).toBeGreaterThan(50)
  expect(heavyIn(loaded)).toEqual([])
  const others = /\/studio\/(reading\/tasks|(assistant|comparison|decision-tables|given|programs|projects|promotions|registry|store|texts|ways)\/)|\/src\/specs\//
  expect([...loaded].filter(([file]) => others.test(file))).toEqual([])
  const bytes = async (files: Iterable<string>) => [...files].reduce((sum, file) => sum + Bun.file(file).size, 0)
  expect(await bytes(loaded.keys())).toBeLessThan(0.6 * (await bytes((await loadedBy(at('../tasks.ts', import.meta.dir))).keys())))
})
