/** What a person reads when the Runtime says no, and the page has no words of its own for the reason: what is true, and never a guess. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { ErrorNotice } from '../ErrorNotice.tsx'

function read(error: Parameters<typeof ErrorNotice>[0]['error'], language: Language = 'en'): string[] {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const html = renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <ErrorNotice error={error} />
    </ConsoleProvider>,
  )
  return [...html.matchAll(/<p( lang="en")?[^>]*>(.*?)<\/p>/gs)].map(([, isEnglish, text]) => `${isEnglish ? '[en] ' : ''}${text!.replace(/<[^>]*>/g, '').replaceAll('&quot;', '"')}`)
}
const no = (code: string, reason: string | null, message = 'The Runtime from which this was copied still works. Stop it first.') => ({ code, reason, message, requestId: 'r-1' })

test('a reason that the page does not know is said in the sentence of the Runtime, and "Somebody else was faster" is no guess any more', () => {
  const number = 'Number for the people who run this: r-1'
  expect(read(no('conflict', 'other_runs'))).toEqual(['This could not be done.', '[en] The Runtime from which this was copied still works. Stop it first.', number])
  expect(read(no('conflict', 'other_runs'), 'de').slice(0, 2)).toEqual(['Das ging nicht.', '[en] The Runtime from which this was copied still works. Stop it first.'])
  expect(read(no('forbidden', 'not_open', 'x'))[0]).toBe('Your role does not allow this.')
  expect(read(no('unavailable', 'no_printer', 'The program that makes a PDF gives no answer now.'))).toEqual(['This is not possible now. Try it again in a moment.', '[en] The program that makes a PDF gives no answer now.', number])
  expect(read(no('bad_request', 'bad_day', 'This day is over.'))).toEqual(['What was entered does not fit, so nothing was changed.', '[en] This day is over.', number])
})

test('where the reason says the same as the general sentence, or the page knows it, the Runtime is not quoted', () => {
  const number = 'Number for the people who run this: r-1'
  for (const reason of [null, 'changed', 'over', 'behind']) expect(read(no('conflict', reason))).toEqual(['Somebody else was faster, or it is over already.', number])
  for (const reason of [null, 'not_allowed']) expect(read(no('forbidden', reason))).toEqual(['Your role does not allow this.', number])
  expect(read(no('too_many', null))).toEqual(['That was too often in a short time. Wait a moment, and try it again.', number])
  expect(read(no('unavailable', 'key_missing'))[0]).toStartWith('A key for encryption is missing')
  expect(read(no('unavailable', 'key_missing'))).toHaveLength(2)
  expect(read(no('unavailable', 'still_counting'))).toEqual(['This is not possible now. Try it again in a moment.', number])
})

test('a sign that nobody sees shows itself in what is quoted', () => {
  expect(read(no('conflict', 'named', 'The set "a\u202eb" is named here.'))[1]).not.toContain('\u202e')
})
