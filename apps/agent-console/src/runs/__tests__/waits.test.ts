/** What a run waits for, in every language: a person who looks at the list sees why a case does not go on. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type WaitsFor, waitSentences } from '../waits.ts'

const one = (about: WaitsFor['about'], more: Partial<WaitsFor> = {}): WaitsFor => ({ about, id: 'a', role: null, people: [], name: null, key: null, pages: null, since: 'Monday', until: 'Friday', ...more })
const say = (language: 'en' | 'de', ...waits: WaitsFor[]): string[] => waitSentences(textsOf(language), waits, (at) => at).map(({ text }) => text)

const WAITS = [
  one('approval', { role: 'finance-lead' }), one('approval', { role: 'finance-head' }), one('question', { id: 'q', people: ['Ada', 'Mia'] }), one('question', { id: 'c', role: 'person:01a2-45c9', people: ['Ben Example'] }),
  one('event', { id: 'money/1', name: 'invoice-paid', key: 'INV-1' }), one('event', { id: 'money/2', name: 'invoice-paid' }), one('time', { id: 'a' }), one('time', { id: 'n', key: 'not_at_this_hour' }), one('worker', { id: 'w', name: 'shop', key: 'get-order', until: null }),
  one('agent', { id: 't', name: 'Freight agent', key: 'freight' }),
  one('connection', { id: 'b', name: 'ledger', until: null }), one('connection', { id: 'm', name: 'ledger', key: 'http', until: null }),
  one('file', { id: 'p', name: 'plans.pdf', pages: { read: 212, of: 1640 }, until: null }), one('file', { id: 'o', pages: { read: 0, of: 6 }, until: null }),
]

test('each of them in English and in German', () => {
  expect(say('en', ...WAITS)).toEqual([
    'Waits for an approval by “finance lead” or “finance head” since Monday',
    'Waits for an answer of Ada or Mia since Monday',
    'Waits for an answer of Ben Example since Monday',
    'Waits for the event “invoice-paid” with the key “INV-1” since Monday, at the latest until Friday',
    'Waits for the event “invoice-paid” since Monday, at the latest until Friday',
    'Goes on by itself on Friday',
    'Ready since Monday. It goes out on Friday, so that it wakes nobody',
    'Waits for a worker of the connection “shop” that can do “get-order”, since Monday',
    'Waits for “Freight agent”, an agent of another platform behind the connection “freight”, since Monday, at the latest until Friday',
    'Waits since Monday until somebody has repaired the connection “ledger”: its system refuses the sign-in',
    'Waits since Monday for a connection “ledger” of the kind “http”: the area has none',
    'Waits since Monday while the pages of “plans.pdf” are read: 212 of 1,640 so far',
    'Waits since Monday while the pages of a file are read: 0 of 6 so far',
  ])
  expect(say('de', ...WAITS)).toEqual([
    'Wartet seit Monday auf eine Freigabe durch „finance lead“ oder „finance head“',
    'Wartet seit Monday auf eine Antwort von Ada oder Mia',
    'Wartet seit Monday auf eine Antwort von Ben Example',
    'Wartet seit Monday auf das Ereignis „invoice-paid“ mit dem Schlüssel „INV-1“, längstens bis Friday',
    'Wartet seit Monday auf das Ereignis „invoice-paid“, längstens bis Friday',
    'Geht am Friday von selbst weiter',
    'Fertig seit Monday. Es geht am Friday hinaus, damit es niemanden weckt',
    'Wartet seit Monday auf einen Worker der Verbindung „shop“, der „get-order“ ausführen kann',
    'Wartet seit Monday auf „Freight agent“, einen Agenten einer anderen Plattform hinter der Verbindung „freight“, längstens bis Friday',
    'Wartet seit Monday, bis jemand die Verbindung „ledger“ repariert hat: Ihr System lehnt die Anmeldung ab',
    'Wartet seit Monday auf eine Verbindung „ledger“ der Art „http“: Der Bereich hat keine',
    'Wartet seit Monday, während die Seiten von „plans.pdf“ gelesen werden: bisher 212 von 1.640',
    'Wartet seit Monday, während die Seiten einer Datei gelesen werden: bisher 0 von 6',
  ])
})

test('a stop, and a pause that ends by itself: with its name where a person knows it', () => {
  const stops = [
    one('stop', { id: 's1', name: 'ledger', key: 'connection', until: null }), one('stop', { id: 's2', name: 'ledger', key: 'connection' }),
    // the id of a run says nothing, and the area is where they are
    one('stop', { id: 's3', name: 'run-1', key: 'run', until: null }), one('stop', { id: 's4', name: null, key: 'area' }), one('stop', { id: 's5', name: 'r-1', key: 'release' }),
  ]
  expect(say('en', ...stops)).toEqual(['Held since Monday, because “ledger” is stopped', 'Held until Friday, because “ledger” is paused', 'Held since Monday by a stop', 'Held until Friday by a pause', 'Held until Friday by a pause'])
  expect(say('de', ...stops)).toEqual(['Angehalten seit Monday, weil „ledger“ gestoppt ist', 'Angehalten bis Friday, weil „ledger“ pausiert ist', 'Angehalten seit Monday durch einen Stopp', 'Angehalten bis Friday durch eine Pause', 'Angehalten bis Friday durch eine Pause'])
})

test('a call that is made again says why: somebody has it open there, or the system takes no more calls', () => {
  const again = ['in_use', 'too_many_calls', 'day_used_up', 'still_at_work', 'a_code_of_tomorrow'].map((key) => one('time', { id: key, key }))
  expect(say('en', ...again)).toEqual([
    'Waits since Monday, because somebody else has open what it wants to change. It is tried again on Friday',
    'Waits since Monday, because the system takes no more calls for now. It is asked again on Friday',
    'Waits since Monday, because the calls that the system takes in a day are used up. It is asked again on Friday',
    'Waits since Monday, because the work over there is not over. It is asked again on Friday',
    'Goes on by itself on Friday',
  ])
  expect(say('de', ...again)).toEqual([
    'Wartet seit Monday, weil jemand anderes offen hat, was geändert werden soll. Nächster Versuch: Friday',
    'Wartet seit Monday, weil das System gerade keine Aufrufe mehr annimmt. Nächster Versuch: Friday',
    'Wartet seit Monday, weil aufgebraucht ist, was das System an einem Tag an Aufrufen annimmt. Nächster Versuch: Friday',
    'Wartet seit Monday, weil die Arbeit dort noch nicht vorbei ist. Nächste Nachfrage: Friday',
    'Geht am Friday von selbst weiter',
  ])
})

test('its turn to ask a model, of which nobody has to do anything', () => {
  const line = one('model', { id: 'draft/model-2', until: null })
  expect(say('en', line)).toEqual(['Waits since Monday for its turn to ask a model: the account there takes only so many questions in a minute. It goes on by itself'])
  expect(say('de', line)).toEqual(['Wartet seit Monday, bis es ein Modell fragen darf: Das Konto dort nimmt nur so viele Fragen in der Minute an. Es geht von selbst weiter'])
})

test('nothing is waited for', () => expect(say('en')).toEqual([]))
