/** A text for people says the name of a file and not its number. A value that a system gets keeps the number. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { FileName } from '../pages/GivenFiles.tsx'
import { LongText } from '../pages/Values.tsx'

const idOf = (n: number) => `file-01a2c0aa-3978-703b-8eb1-${String(n).padStart(12, '0')}`
const NAMES: Record<string, string> = { [idOf(1)]: 'note of 3 May.jpg', [idOf(2)]: '<b>yes\u202e.pdf' }
const nameFile = (id: string) => (NAMES[id] ? <FileName name={NAMES[id]} /> : id)
const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
const console = createConsole({ base: 'http://runtime.test/agents/', build: '', memory: createMemory(), window })
const read = (text: string, isNamed = true): string => renderToStaticMarkup(<ConsoleProvider console={console}><LongText text={text} {...(isNamed && { nameFile })} /></ConsoleProvider>)
const words = (html: string): string => html.replace(/<[^>]*>/g, '')

test('each number that has a name is replaced by it, wherever it stands, and all other words stay', () => {
  expect(words(read(`Look at ${idOf(1)}, not at ${idOf(3)}. ${idOf(1)}`))).toBe(`Look at note of 3 May.jpg, not at ${idOf(3)}. note of 3 May.jpg`)
  expect(words(read(idOf(1)))).toBe('note of 3 May.jpg')
  expect(words(read(`x${idOf(1)} ${idOf(1)}0`))).toBe(`x${idOf(1)} ${idOf(1)}0`)
})

test('the name is a text of whoever gave the file: it is set apart, brings no format, and no sign that turns the words around', () => {
  const html = read(`Is ${idOf(2)} right?`)
  expect(html).toMatch(/Is <bdi class="[^"]*font-semibold[^"]*">&lt;b&gt;yes[^<\u202e]*\.pdf<\/bdi> right\?/)
})

test('without names the number stands there, as a system gets it', () => {
  expect(words(read(`Look at ${idOf(1)}`, false))).toBe(`Look at ${idOf(1)}`)
})

test('the line break at the end of a question over several lines is no sign for people, and the value for a system keeps it', () => {
  expect(words(read('Is this right?\n'))).toBe('Is this right?')
  expect(words(read('Is this right?\n\n'))).toBe('Is this right?↵')
  expect(words(read('INV-1\n', false))).toBe('INV-1↵')
})

test('of a text with a thousand numbers only the first ten get a name', () => {
  const text = Array.from({ length: 12 }, (_, n) => idOf(n + 1)).join(' ')
  const all = renderToStaticMarkup(<ConsoleProvider console={console}><LongText text={text} nameFile={(id) => `[${id.slice(-2)}]`} /></ConsoleProvider>)
  expect(words(all).match(/\[\d\d\]/g)).toHaveLength(10)
})
