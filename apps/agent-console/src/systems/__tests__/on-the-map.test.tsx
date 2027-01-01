/** What of the company map stands on a connection (USE-7, #2471): what has no answer any more without it, and what then lacks a part. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { OnTheMap, StopsOnTheMap } from '../pages/OnTheMap.tsx'
import type { OfMap } from '../state.ts'

const entry = (more: Partial<OfMap> = {}): OfMap => ({ kind: 'number', id: 'turnover', title: 'Turnover', package: 'Sales desk', others: [], goesOn: false, ...more })
const CUSTOMER = entry({ kind: 'thing', id: 'customer', title: 'Customer', others: ['crm', 'support'], goesOn: true })
function html(entries: OfMap[], language: Language = 'en', Shown = OnTheMap): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <Shown entries={entries} />
    </ConsoleProvider>,
  )
}
const said = (entries: OfMap[], language?: Language): string => html(entries, language).replace(/<[^>]+>/g, '|').replace(/\s*\|[\s|]*/g, '|')

test('what has no answer any more, and what lies elsewhere too, each with its kind, its package and what else it needs', () => {
  expect(said([CUSTOMER, entry({ others: ['crm'] }), entry({ kind: 'link', id: 'l', title: 'The customer of an order' })])).toBe(
    '|Of the company map|Without this connection, no question about these has an answer:|Turnover|Number · also needs crm · in the package Sales desk|The customer of an order|Link · in the package Sales desk|Without this connection a part of these is missing. An answer that needs that part gives no number:|Customer|Thing · also lies in crm and support · in the package Sales desk|',
  )
  // nothing is said of a list that is empty, and nothing at all where no map is
  expect(said([CUSTOMER])).not.toContain('no question about these')
  expect(said([entry()])).not.toContain('a part of these is missing')
  expect(html([])).toBe('')
  expect(said([CUSTOMER, entry()], 'de')).toContain('|Customer|Ding · liegt auch in crm und support · im Paket Sales desk|')
})

test('the question before it goes away names what stops then, and says nothing where everything goes on', () => {
  expect(html([CUSTOMER], 'en', StopsOnTheMap)).toBe('')
  expect(html([CUSTOMER, entry()], 'en', StopsOnTheMap)).toBe('<p>Without it, no question about Turnover of the company map has an answer.</p>')
  expect(html(Array.from({ length: 7 }, (_, i) => entry({ id: `n${i}`, title: `N${i}` })), 'de', StopsOnTheMap)).toBe('<p>Ohne sie hat keine Frage zu 7 Einträgen der Unternehmenskarte mehr eine Antwort, etwa N0, N1, N2, N3 und N4.</p>')
})

test('a thousand of them: ten are there at once, and the others with a press. A name is shown as it was typed', () => {
  const page = html(Array.from({ length: 1000 }, (_, i) => entry({ id: `n${i}`, title: `Number ${i}` })))
  expect(page.indexOf('<details')).toBeGreaterThan(page.indexOf('Number 9<'))
  expect(page).toContain('990 more')
  // the others are worked out when somebody opens them: a page with all thousand came half a second later
  expect(page.match(/<li/g)).toHaveLength(10)
  expect(html([entry({ title: '<b>Größe</b> 😀' })])).toContain('&lt;b&gt;Größe&lt;/b&gt; 😀')
})
