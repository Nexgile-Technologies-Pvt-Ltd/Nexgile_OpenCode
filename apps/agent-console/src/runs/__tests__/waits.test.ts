/** What a run waits for, in every language: a person who looks at the list sees why a case does not go on. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type WaitsFor, waitSentences } from '../waits.ts'

const one = (about: WaitsFor['about'], more: Partial<WaitsFor> = {}): WaitsFor => ({ about, id: 'a', role: null, people: [], name: null, key: null, since: 'Monday', until: 'Friday', ...more })
const say = (language: 'en' | 'de', ...waits: WaitsFor[]): string[] => waitSentences(textsOf(language), waits, (at) => at).map(({ text }) => text)

const WAITS = [
  one('approval', { role: 'finance-lead' }), one('approval', { role: 'finance-head' }), one('question', { id: 'q', people: ['Ada', 'Mia'] }), one('question', { id: 'c', role: 'person:01a2-45c9', people: ['Ben Example'] }),
  one('event', { id: 'money/1', name: 'invoice-paid', key: 'INV-1' }), one('event', { id: 'money/2', name: 'invoice-paid' }), one('time', { id: 'a' }), one('worker', { id: 'w', name: 'shop', key: 'get-order', until: null }),
  one('agent', { id: 't', name: 'Freight agent', key: 'freight' }),
  one('connection', { id: 'b', name: 'ledger', until: null }), one('connection', { id: 'm', name: 'ledger', key: 'http', until: null }),
]

test('each of them in English and in German', () => {
  expect(say('en', ...WAITS)).toEqual([
    'Waits for an approval by “finance lead” or “finance head” since Monday',
    'Waits for an answer of Ada or Mia since Monday',
    'Waits for an answer of Ben Example since Monday',
    'Waits for the event “invoice-paid” with the key “INV-1” since Monday, at the latest until Friday',
    'Waits for the event “invoice-paid” since Monday, at the latest until Friday',
    'Goes on by itself on Friday',
    'Waits for a worker of the connection “shop” that can do “get-order”, since Monday',
    'Waits for “Freight agent”, an agent of another platform behind the connection “freight”, since Monday, at the latest until Friday',
    'Waits since Monday until somebody has repaired the connection “ledger”: its system refuses the sign-in',
    'Waits since Monday for a connection “ledger” of the kind “http”: the area has none',
  ])
  expect(say('de', ...WAITS)).toEqual([
    'Wartet seit Monday auf eine Freigabe durch „finance lead“ oder „finance head“',
    'Wartet seit Monday auf eine Antwort von Ada oder Mia',
    'Wartet seit Monday auf eine Antwort von Ben Example',
    'Wartet seit Monday auf das Ereignis „invoice-paid“ mit dem Schlüssel „INV-1“, längstens bis Friday',
    'Wartet seit Monday auf das Ereignis „invoice-paid“, längstens bis Friday',
    'Geht am Friday von selbst weiter',
    'Wartet seit Monday auf einen Worker der Verbindung „shop“, der „get-order“ ausführen kann',
    'Wartet seit Monday auf „Freight agent“, einen Agenten einer anderen Plattform hinter der Verbindung „freight“, längstens bis Friday',
    'Wartet seit Monday, bis jemand die Verbindung „ledger“ repariert hat: Ihr System lehnt die Anmeldung ab',
    'Wartet seit Monday auf eine Verbindung „ledger“ der Art „http“: Der Bereich hat keine',
  ])
})

test('nothing is waited for', () => expect(say('en')).toEqual([]))
