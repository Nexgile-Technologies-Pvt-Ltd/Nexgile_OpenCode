import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const STUDIO = join(import.meta.dir, '..')
const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(STUDIO)].filter((path) => !path.includes('__tests__')).map((path) => path.replaceAll('\\', '/')).sort()
const textOf = (path: string) => readFileSync(join(STUDIO, path), 'utf8')

/**
 * The code of a window or of a part comes when somebody opens it. It can stay away: a laptop goes to another network, or a release took the file
 * away. `React.lazy` alone asks once, and then the whole page is gone with what the person has written there.
 */
describe('code that comes late', () => {
  it('is asked for with `lazyPart`, which says in its own place that it did not come, or with `lazyCode` for a whole page', () => {
    expect(files.filter((path) => /^import [^\n]*\blazy\b[^\n]* from 'react'|\bReact\.lazy\(/m.test(textOf(path)))).toEqual([])
  })

  it('is asked for again when one request got lost', () => {
    const asked = files.flatMap((path) => [...textOf(path).matchAll(/^.*?(?<!typeof )\bimport\(.*$/gm)].map(([line]) => ({ path, line: line.trim() })))
    expect(asked.length).toBeGreaterThan(50)
    // one with a name goes on to `lazyPart` a line later, so that the page can also ask for the code before it is needed
    const isNamed = ({ path, line }: { path: string; line: string }) => {
      const name = /^const (\w+) = \(\) => import\(/.exec(line)?.[1]
      return name !== undefined && new RegExp(`\\blazyPart\\(${name}\\b`).test(textOf(path))
    }
    // `lateCode` of the shell forgets what did not come, so that the next one who needs it asks again (shell/__tests__/late-code.test.ts)
    // the engine of the policies loads in a worker, and its next check asks for it again
    expect(asked.filter(({ path, line }) => path !== 'code/cedar.ts' && !isNamed({ path, line }) && !/\b(?:lazyPart|lazyCode|lateCode|fetchCode|page|lazy)\(/.test(line)).map(({ path, line }) => `${path}: ${line.slice(0, 120)}`)).toEqual([])
  })
})
