/**
 * What a start loads. The first sign of `nexgile` is there 100 ms after Enter, and an engine answers in half a second, only because neither of
 * them reads what a start does not need. One line `import … from` too many takes that away without any other test noticing, so this one looks.
 */
import { describe, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..', '..')

/** The files that are read before the first line of `entry` runs: everything that is not behind an `await import(…)`. */
async function readAtStart(entry: string): Promise<string[]> {
  const made = await Bun.build({ entrypoints: [join(ROOT, entry)], target: 'bun', external: ['electron'], metafile: true })
  // Bun names them from the folder that the tests were started in
  const files = new Map(Object.entries(made.metafile!.inputs).map(([path, file]) => [resolve(path), file.imports.filter((next) => next.kind !== 'dynamic-import').map((next) => resolve(next.path))]))
  const seen = new Set([join(ROOT, entry)])
  // A set that grows is walked to its end
  for (const path of seen) for (const next of files.get(path)!) if (files.has(next)) seen.add(next)
  return [...seen]
}

const TEXTS = 'shared/src/i18n/locales/en.json'

describe('what a start loads', () => {
  test('the window: no command, no libraries of the engine and not the texts of the whole app', async () => {
    const files = await readAtStart('apps/terminal/src/main.ts')
    expect(files.length).toBeGreaterThan(20)
    expect(files.filter((path) => /terminal\/src\/(commands|print|plain|talk)\/|screen\/(run|app)\./.test(path))).toEqual([])
    expect(files.filter((path) => path.endsWith(TEXTS) || /claude-agent-sdk|elkjs|react|shiki/.test(path))).toEqual([])
    expect(files.length).toBeLessThan(200)
  }, 60_000)

  test('a chat on the screen: the same, with what a chat shows', async () => {
    const files = await readAtStart('apps/terminal/src/screen/run.ts')
    expect(files.filter((path) => path.endsWith(TEXTS) || /claude-agent-sdk|elkjs|node_modules\/react\/|shiki/.test(path))).toEqual([])
    expect(files.length).toBeLessThan(450)
  }, 60_000)

  test('the engine: the client of the cloud, with the shapes of all its answers, comes when the cloud is asked', async () => {
    const files = await readAtStart('apps/terminal/src/engine/process.ts')
    expect(files.length).toBeGreaterThan(1_000)
    expect(files.filter((path) => /platform-client\/src\/(index|routes|mcp-tools|platform-client)\.ts$/.test(path))).toEqual([])
  }, 60_000)
})
