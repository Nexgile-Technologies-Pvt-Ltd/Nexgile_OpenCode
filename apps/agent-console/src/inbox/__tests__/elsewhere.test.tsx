/** Why somebody is asked where something goes, on the page of an approval and in a conversation: it is another bank account, address or mailbox than before (#2215). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { Elsewhere } from '../pages/Elsewhere.tsx'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
const OLD = 'DE89370400440532013000'
const NEW = 'GB29NWBK60161331926819'
const another = { kind: 'another' as const, to: [NEW], for: ['K-1042'], count: 12, since: '2026-03-03T10:00:00.000Z', last: '2026-11-12T10:00:00.000Z', was: [OLD], isHidden: false }

function read(language: Language, elsewhere: Approval['elsewhere'], state = 'open'): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <Elsewhere view={{ elsewhere, state }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('it says for whom, how many went to the other place, when the last one did, both places, and how to ask', () => {
  expect(read('en', another)).toBe(`Goes somewhere else than before For K-1042, 12 went to other places since 3 Mar 2026, the last one on 12 Nov 2026. The last one went to ${OLD} This one goes to ${NEW} Before you say yes, ask them in a way that you knew before, and not by a telephone number or a link in a new letter. After a yes this place is known, and the next ones go there without this question.`)
  expect(read('de', another)).toBe(`Geht woandershin als bisher Für K-1042 ging seit dem 3. März 2026 schon 12-mal etwas an andere Ziele, zuletzt am 12. Nov. 2026. Zuletzt ging es an ${OLD} Dies hier geht an ${NEW} Fragen Sie dort nach, bevor Sie Ja sagen, und zwar auf einem Weg, den Sie schon kannten, nicht über eine Telefonnummer oder einen Link aus einem neuen Schreiben. Nach einem Ja ist das Ziel bekannt, und für die nächsten wird nicht mehr danach gefragt.`)
  expect(read('en', { ...another, count: 1, for: ['K-1042', 'Berlin'] })).toContain('For K-1042 and Berlin, one went to another place on 12 Nov 2026.')
  expect(read('de', { ...another, count: 1 })).toContain('Für K-1042 ging am 12. Nov. 2026 schon einmal etwas an ein anderes Ziel.')
})

test('where it is hidden nobody can compare the two, and it says who can change that', () => {
  const hidden = read('en', { ...another, to: ['[iban 1 xhwrc]'], was: null, isHidden: true })
  expect(hidden).not.toContain('The last one went to')
  expect(hidden).toContain('Where it goes is hidden here, so you cannot compare the two. An administrator of the area can let those who decide read it.')
  expect(read('en', { ...another, was: null })).not.toContain('hidden')
})

test('the first one, and one of which nobody can tell where it goes', () => {
  const first = { ...another, kind: 'first' as const, count: 0, since: null, last: null, was: null }
  expect(read('en', first)).toStartWith(`The first one for K-1042 No earlier one is known here, so nobody has looked at this place yet. This one goes to ${NEW} Before you say yes, ask them`)
  expect(read('de', first)).toStartWith('Das erste Mal für K-1042 Es ist hier nichts Früheres bekannt')
  const unknown = { ...first, kind: 'unknown' as const, to: [] }
  expect(read('en', unknown)).toBe('Nobody can tell whether anything went there before It does not say where this goes, or for whom it is. Before you say yes, ask them in a way that you knew before, and not by a telephone number or a link in a new letter.')
  expect(read('de', unknown)).toStartWith('Niemand kann sagen, ob schon einmal etwas dorthin ging')
})

test('once it is decided the reason stays and the advice goes, and nothing stands there when that is not why', () => {
  expect(read('en', another, 'used')).toEndWith(`This one goes to ${NEW}`)
  expect(read('en', null)).toBe('')
})

test('a letter of another alphabet in an account stands out, and nothing from outside can turn the text around', () => {
  expect(read('en', { ...another, to: ['DЕ89370400440532013000'] })).toContain('Letters of another alphabet that look like Latin ones: Е')
  expect(read('en', { ...another, for: ['K\u202e1042'], to: ['GB\u202e29'] })).not.toContain('\u202e')
})
