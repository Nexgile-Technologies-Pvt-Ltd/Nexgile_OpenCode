/** What others wrote into the values of a run stands in its story with the signs that nobody sees written out, so that it reads as it is. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { StoryView } from '../pages/StoryView.tsx'
import type { StoryGroup, StoryLine } from '../story.ts'
import { timesIn } from '../times.ts'

/** Turns the direction of what follows: "gpj.exe" reads as "exe.jpg". */
const TURNS = '\u202e'
const at = '2027-01-04T09:00:00Z'
const line = (number: number, more: Partial<StoryLine> = {}): StoryLine => ({ kind: 'line', number, at, text: 'Ada let it try again.', tone: 'plain', facts: [], values: 'shown', ...more })

function read(...items: Array<StoryLine | StoryGroup>): string {
  const memory = createMemory()
  memory.set('language', 'en')
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <StoryView isWhole items={items} times={timesIn('en', 'Europe/Berlin', at, '2027-02-01T00:00:00Z')} />
    </ConsoleProvider>,
  )
}

test('in a sentence, the name of a group, and the names and values under it', () => {
  const facts: StoryLine['facts'] = [
    { label: `Note${TURNS}`, values: [{ name: `from${TURNS}`, value: `gpj.exe${TURNS}` }], pages: [{ name: `Terms${TURNS}`, to: '/areas/finance/knowledge' }], outside: [{ name: `Price list${TURNS}`, url: new URL('https://files.test/4711') }] },
    { label: `Program${TURNS}`, values: [], written: `print(1)${TURNS}` },
  ]
  const html = read(line(1, { text: `“Read it${TURNS}” failed.`, facts }), { kind: 'group', key: 'sides', number: 2, at, text: `Each of them${TURNS}`, tone: 'plain', items: [line(3)] })
  expect(html).not.toContain(TURNS)
  for (const words of ['“Read it[U+202E]” failed.', '>Note[U+202E]<', 'from[U+202E]: gpj.exe[U+202E]', 'Terms[U+202E]', 'Price list[U+202E]', 'aria-label="Program[U+202E]"', 'print(1)[U+202E]', 'Each of them[U+202E]']) expect(html).toContain(words)
})
