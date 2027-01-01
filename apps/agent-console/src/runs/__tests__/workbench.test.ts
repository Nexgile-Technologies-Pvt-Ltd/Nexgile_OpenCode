/** What the page about a workbench works out by itself: how much is used, what is new, and the folder. */
import { expect, test } from 'bun:test'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LANGUAGES, LOCALES, makeTexts } from '../../i18n/all.ts'
import { hasWorkbench } from '../has-workbench.ts'
import { type Acts, type FolderEntry, hasWords, lastLines, memoryWords, packagesWords, saysMore, treeOf, type WorkbenchAct, withNewest } from '../workbench.ts'
import { views } from './made-up.ts'

const page = (from: number, to: number, hasMore: boolean): Acts => ({ acts: Array.from({ length: from - to + 1 }, (_, nth) => ({ number: from - nth })) as Acts['acts'], hasMore })
const numbers = (known: Acts): number[] => known.acts.map(({ number }) => number)

test('new acts go before the known ones, each once, and what was loaded of the earlier ones stays', () => {
  expect(numbers(withNewest(null, page(5, 1, false)))).toEqual([5, 4, 3, 2, 1])
  const known = page(120, 21, true)
  const next = withNewest(known, page(123, 104, true))
  expect(numbers(next)).toEqual([123, 122, 121, ...numbers(known)])
  expect(next.hasMore).toBe(true)
  expect(withNewest(known, page(120, 101, true)).acts).toHaveLength(100)
  // more has happened than one page holds: nothing is left out without a word
  expect(withNewest(known, page(200, 181, true))).toEqual(page(200, 181, true))
  // the first act of all came after an empty page
  expect(numbers(withNewest({ acts: [], hasMore: false }, page(3, 3, false)))).toEqual([3])
  // the workbench is there for a second time, and its known acts are the last ones that there are
  expect(numbers(withNewest(page(4, 3, false), page(9, 3, false)))).toEqual([9, 8, 7, 6, 5, 4, 3])
})

test('memory and folder stand in the unit of what they may have', () => {
  const [en, de] = LANGUAGES.map((language) => makeTexts(language, LOCALES[language]))
  expect(memoryWords(en!, 1.12 * 2 ** 30, 4096)).toEqual({ now: '1.1', most: '4\u00A0GB' })
  expect(memoryWords(de!, 1.12 * 2 ** 30, 4096)).toEqual({ now: '1,1', most: '4\u00A0GB' })
  expect(memoryWords(en!, 40.4 * 2 ** 20, 512)).toEqual({ now: '40', most: '512\u00A0MB' })
  expect(memoryWords(en!, 0, 1536)).toEqual({ now: '0', most: '1.5\u00A0GB' })
})

test('packages stand with the place that they come from, and "*" is every one of it', () => {
  const [en] = LANGUAGES.map((language) => makeTexts(language, LOCALES[language]))
  expect(packagesWords(en!, [{ from: 'npm', names: ['prettier', '@shop/*'] }, { from: 'pypi', names: ['*'] }])).toBe('prettier, @shop/* from npm; every package of pypi that the area allows')
})

test('of a long output its last lines stand in the shell, and how many are before them', () => {
  expect(lastLines('one\ntwo\n\n')).toEqual({ text: 'one\ntwo', before: 0 })
  const long = Array.from({ length: 40 }, (_, nth) => `line ${nth + 1}`).join('\n')
  expect(lastLines(long, 3)).toEqual({ text: 'line 38\nline 39\nline 40', before: 37 })
  expect(lastLines('')).toEqual({ text: '', before: 0 })
})

test('the folder is a tree, with folders first, and one that has no line of its own is there all the same', () => {
  const entry = (path: string, kind: FolderEntry['kind'] = 'file'): FolderEntry => ({ path, kind, size: kind === 'file' ? 3 : null, changedAt: null, to: null })
  const tree = treeOf([entry('a.txt'), entry('report', 'folder'), entry('report/table.csv'), entry('src/deep/one.ts'), entry('zero', 'folder'), entry('b', 'link')])
  expect(tree.map(({ name, inside }) => [name, inside.map((one) => one.name)])).toEqual([['report', ['table.csv']], ['src', ['deep']], ['zero', []], ['a.txt', []], ['b', []]])
  expect(tree[1]!.inside[0]!.inside[0]).toMatchObject({ name: 'one.ts', path: 'src/deep/one.ts' })
  expect(treeOf([])).toEqual([])
  // so many files take no second
  const many = Array.from({ length: 5000 }, (_, nth) => entry(`node_modules/p${nth % 100}/f${nth}.js`))
  const began = performance.now()
  expect(treeOf(many)[0]!.inside).toHaveLength(100)
  expect(performance.now() - began).toBeLessThan(1000)
})

test('a run has the page when a step is one, or when an agent has begun one as a tool', () => {
  expect(hasWorkbench({ repair: { kind: 'workbench' } }, [])).toBe(true)
  expect(hasWorkbench({ look: { kind: 'agent' } }, [])).toBe(false)
  expect(hasWorkbench({ look: { kind: 'agent' } }, views([{ type: 'workbench.opened', v: 1, step: 'look', times: 1, image: 'general', sites: [], never: [], packages: [], entries: 0, ms: 9 }]))).toBe(true)
})

test('the code and the time of a command stand on the page in its language, so the sentence that the agent read about them does not', () => {
  // the sentences of `commandWords` in the Runtime
  for (const says of ['Command 3 ended with code 1 after 1.3 s.', 'Command 1 ended with code 0 after 0.0 s.', 'Command 12 ended with code 127 after 2 min 5 s.', 'Command 2 ended with code 2 after 61 s.']) expect(saysMore({ says })).toBeNull()
  const lost = 'Command 3 did not come to its end. Somebody stopped it.'
  expect(saysMore({ says: lost })).toBe(lost)
  expect(saysMore({ says: 'It began anew. Command 12 ended with code 1 after 61 s. The output was not let in.' })).toBe('It began anew. The output was not let in.')
  expect(saysMore({ says: null })).toBeNull()
})

test('an act is found by what was done, by whom, and by what it printed, reached, loaded or was refused, whatever the letters are', () => {
  const act = {
    on: 'npm test -- Preis', by: { id: 'p', name: 'Zoë Übel' }, says: 'It was ended after 5 seconds.', output: '14 passing', reached: ['files.example.test'],
    refused: [{ what: 'evil.example.test', why: 'It is not on the list.' }], packages: [{ from: 'npm', name: 'left-pad', version: '1.3.0', because: 'named' }],
  } as unknown as WorkbenchAct
  for (const words of ['preis', 'zoë ü', 'after 5', '14 pass', 'files.example', 'evil', 'not on the list', 'left-pad 1.3', 'ZOE UBEL', 'Zoe\u0308']) expect([words, hasWords(act, lookedFor(words), '')]).toEqual([words, true])
  expect([hasWords(act, 'schreibt', ''), hasWords(act, 'schreibt', 'schreibt repair.py')]).toEqual([false, true])
  expect(hasWords({ ...act, on: null, by: null, says: null, output: null, reached: [], refused: [], packages: [] }, 'null', '')).toBe(false)
})
