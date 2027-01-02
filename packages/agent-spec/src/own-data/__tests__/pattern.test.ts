import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** The tests in the browser run in Node 22, and the Console in browsers of the last years: neither reads `(?-i:…)`, and the program stops when it is loaded. */
test('no pattern of the packages that they load switches a flag for a part of it', () => {
  const root = resolve(import.meta.dir, '../../../..')
  const wrong = ['agent-spec', 'agent-ontology', 'agent-connectors'].flatMap((name) =>
    readdirSync(join(root, name, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('catalogue') && !file.includes('__tests__'))
      .filter((file) => /\(\?(?:[ims]+(?:-[ims]+)?|-[ims]+):/u.test(readFileSync(join(root, name, 'src', file), 'utf8').replace(/^\s*(?:\/?\*|\/\/).*$/gmu, '')))
      .map((file) => `${name}/src/${file}`))
  expect(wrong).toEqual([])
})
