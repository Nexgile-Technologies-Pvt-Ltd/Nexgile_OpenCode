/** Nothing of the Console moves for a person who asked the system for less motion (WCAG 2.3.3): what turns, breathes or slides says so where it is written. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { Glob } from 'bun'

const SRC = join(import.meta.dir, '../..')
const MOVES = /(?<![\w-])((?:[\w-]+:)*)(animate-(?!none|\[appear)[\w[]|transition-(?:transform|all|\[(?:width|height|translate|scale|rotate)))/g

/** The classes that move something (`appear` only comes a little later), without `motion-safe:` before them and without `motion-reduce:` beside them. */
const moving = (text: string): string[] =>
  text.split('\n').flatMap((line) => [...line.matchAll(MOVES)].filter(([, before]) => !before!.includes('motion-safe:') && !/motion-reduce:(transition|animate)-none/.test(line)).map(([found]) => found))

test('what moves in the Console stands still for whoever wants less of it', async () => {
  const found: string[] = []
  for await (const file of new Glob('**/*.tsx').scan({ cwd: SRC })) {
    if (!file.includes('__tests__')) found.push(...moving(await Bun.file(join(SRC, file)).text()).map((one) => `${file}: ${one}`))
  }
  expect(found).toEqual([])
  expect(moving('className="animate-spin"\nclassName="md:transition-transform"\nclassName="motion-safe:animate-pulse animate-none"\nclassName="transition-[width] motion-reduce:transition-none"')).toEqual(['animate-s', 'md:transition-transform'])
})
