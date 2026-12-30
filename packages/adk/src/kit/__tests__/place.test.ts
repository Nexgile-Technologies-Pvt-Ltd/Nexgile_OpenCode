/** The place in the code that a stack names, in the words of each engine and system. */
import { expect, test } from 'bun:test'
import { folderOfKit, framesOf } from '../place.ts'

const lines: Array<[line: string, place: string | null]> = [
  ['    at refund (/home/mia/agents/src/index.ts:12:3)', '/home/mia/agents/src/index.ts 12 3'],
  ['    at /home/mia/agents/src/index.ts:12:3', '/home/mia/agents/src/index.ts 12 3'],
  ['    at async refund (/home/mia/agents/src/index.ts:12:3)', '/home/mia/agents/src/index.ts 12 3'],
  // blanks and brackets in the path
  ['    at refund (/home/mia/my agents (new)/src/index.ts:12:3)', '/home/mia/my agents (new)/src/index.ts 12 3'],
  ['    at /home/mia/my agents (new)/src/index.ts:12:3', '/home/mia/my agents (new)/src/index.ts 12 3'],
  ['    at async file:///home/mia/my%20agents%20(new)/src/index.ts:12:3', '/home/mia/my agents (new)/src/index.ts 12 3'],
  ['    at new Refund (C:\\Users\\Mia Smith\\agents\\index.ts:12:3)', 'C:\\Users\\Mia Smith\\agents\\index.ts 12 3'],
  ['    at C:\\Users\\Mia (x)\\index.ts:12:3', 'C:\\Users\\Mia (x)\\index.ts 12 3'],
  ['    at file:///C:/Users/Mia%20Smith/index.ts:12:3', 'C:/Users/Mia Smith/index.ts 12 3'],
  // names with more than a word
  ['    at Object.when [as map] (file:///home/mia/index.ts:12:3)', '/home/mia/index.ts 12 3'],
  ['    at Object.<anonymous> (/home/mia/index.ts:12:3)', '/home/mia/index.ts 12 3'],
  // as Safari and Firefox write it
  ['refund@/home/mia/my agents/index.ts:12:3', '/home/mia/my agents/index.ts 12 3'],
  ['refund@file:///home/mia/index.js:12:3', '/home/mia/index.js 12 3'],
  ['    at processTicksAndRejections (node:internal/process/task_queues:12:3)', 'node:internal/process/task_queues 12 3'],
  ['    at processTicksAndRejections (native:7:39)', 'native 7 39'],
  // no place
  ['    at Array.map (<anonymous>)', null],
  ['    at async Promise.all (index 0)', null],
  ['TypeError: nothing is at home', null],
  ['', null],
]

test.each(lines)('%s', (line, place) => {
  expect(framesOf(line).map(({ file, line, column }) => `${file} ${line} ${column}`)).toEqual(place === null ? [] : [place])
})

test.each([
  ['/home/mia/nexgile/packages/adk/src/kit/place.ts', '/home/mia/nexgile/packages/adk/src/kit/'],
  // the package of npm, with npm and with pnpm: the code of the kit is spread over files
  ['/home/mia/kit/node_modules/@nexgile/adk/dist/parts/index-1a2b.js', '/home/mia/kit/node_modules/@nexgile/adk/dist/'],
  ['C:\\Mia Smith\\node_modules\\.pnpm\\@nexgile+adk@1.8.0\\node_modules\\@nexgile\\adk\\dist\\index.js', 'C:\\Mia Smith\\node_modules\\.pnpm\\@nexgile+adk@1.8.0\\node_modules\\@nexgile\\adk\\dist\\'],
  // bundled into one file of somebody else
  ['/home/mia/shop/dist/server.js', '/home/mia/shop/dist/server.js'],
])('the kit is at home in %s', (here, home) => {
  expect(folderOfKit(here)).toBe(home)
})
