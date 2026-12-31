/** What a person reads who decides about a sentence that a model holds against a rule. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { AgainstRule, type AgainstRuleProps } from '../pages/AgainstRule.tsx'

const RULE: AgainstRuleProps = { name: 'Promises a return', question: 'promises-return', severity: 'high', sets: ['finance'], sentence: 'You will double your money by June.', words: 'double your money', reason: 'It promises a gain.' }
function markup(language: Language, more: Partial<AgainstRuleProps> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <AgainstRule {...RULE} {...more} />
    </ConsoleProvider>,
  )
}
const plain = (html: string): string => html.replaceAll('</p>', '\n').replace(/<[^>]*>/g, ' ').replaceAll(/ +/g, ' ')

test('the rule, how bad it is, for which law, the sentence with its words, and why', () => {
  const english = plain(markup('en'))
  for (const words of ['high', 'Against the rule “Promises a return”', 'Finance in the EU', 'Why the model says so: It promises a gain.']) expect(english).toContain(words)
  expect(markup('en')).toContain('You will <strong>double your money</strong> by June.')
  const german = plain(markup('de'))
  for (const words of ['hoch', 'Gegen die Regel „Verspricht einen Ertrag“', 'Finanzen in der EU', 'Warum das Modell das sagt: It promises a gain.']) expect(german).toContain(words)
})

test('words that do not stand there make nothing thick, and nothing from outside is a part of the page', () => {
  for (const words of ['triple', '', null]) expect(markup('en', { words })).not.toContain('<strong>')
  expect(markup('en', { sentence: 'a <b>b</b> \u202Ec', words: null })).toContain('a &lt;b&gt;b&lt;/b&gt; [U+202E]c')
  expect(markup('en', { reason: '<img src=x> \u202Ec' })).toContain('&lt;img src=x&gt; [U+202E]c')
  expect(markup('en', { question: 'of-a-newer-runtime', name: 'A \u202Enew rule', sets: ['a-new-law'] })).toContain('A [U+202E]new rule')
})

test('whoever does not see the values reads which rule it was, and no word of the text. A rule of the area keeps its own name', () => {
  const closed = markup('en', { sentence: null, words: null, reason: null })
  expect([closed.includes('Promises a return'), closed.includes('<blockquote'), closed.includes('Why the model')]).toEqual([true, false, false])
  expect(plain(markup('de', { question: null, sets: [], name: 'Promises a return' }))).toContain('Gegen die Regel „Promises a return“')
})
