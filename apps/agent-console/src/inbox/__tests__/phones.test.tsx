/** What a person reads about the telephones that a request reaches (docs/agents/telephone-numbers.md): what is odd about a number, its country, and where it is from. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { type Language, LOCALES, textsOf } from '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { otherReadings } from '../other-reading.ts'
import { OddPhone, type OddPhoneProps } from '../pages/OddPhone.tsx'
import { phonesInWords } from '../phones.ts'
import type { Approval } from '../words.ts'

function odd(language: Language, is: OddPhoneProps['phone']['is'], of: Partial<Omit<OddPhoneProps, 'phone'> & OddPhoneProps['phone']> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const { address = '+441712345678', near = [], country = 'GB', read = null } = of
  const markup = renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <OddPhone path={['to']} address={address} near={near} phone={{ is, country, read }} field="To" />
    </ConsoleProvider>,
  )
  return markup.replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

describe('a number that is not as the agent has read it', () => {
  test('a country that the agent has put in front: what it has read, which country that is, and what is meant most likely', () => {
    expect(odd('en', 'added', { read: '0171 2345678', near: ['+491712345678'] })).toBe('To: the agent has put the country in front by itself It has read “0171 2345678”, without a country, and nothing beside it says that it is this one: United Kingdom. If it is wrong, a stranger gets the message. Most likely +491712345678 is meant.')
    expect(odd('de', 'added', { read: '0171 2345678', near: ['+491712345678'] })).toBe('To: Das Land hat der Agent von sich aus davorgesetzt Gelesen hat er „0171 2345678“, ohne Land, und nichts daneben sagt, dass es dieses ist: Vereinigtes Königreich. Wenn es falsch ist, bekommt ein Fremder die Nachricht. Gemeint ist wohl +491712345678.')
  })

  test('another country, none at all, a number that nobody has said, and a telephone at the wall', () => {
    expect(odd('en', 'other_country', { read: '+49 171 2345678', near: ['+491712345678'] })).toContain('“+441712345678” belongs to: United Kingdom. The agent has read “+49 171 2345678”. Most likely +491712345678 is meant.')
    expect(odd('en', 'dropped', { address: '0664 1234567', country: 'DE', read: '0664 1234567', near: ['+436641234567'] })).toContain('To: this number says no country')
    expect(odd('en', 'nowhere')).toContain('“+441712345678” stands in nothing that the agent had for this work.')
    expect(odd('en', 'nowhere', { near: ['+441712354678', '+441712345687'] })).toEndWith('It has read +441712354678 or +441712345687.')
    expect(odd('en', 'landline', { address: '+49 30 1234567', country: 'DE' })).toBe('To: a text message goes to a landline “+49 30 1234567” is a landline (Germany). Nobody reads a text message there, and nobody hears that it was not read.')
    for (const is of ['added', 'other_country', 'dropped', 'nowhere', 'landline'] as const) for (const language of ['en', 'de'] as const) expect(odd(language, is, { read: '0171' })).not.toMatch(/\{\{|inbox\./)
  })

  test('the number that is meant is one press away, in a list too', () => {
    const view = { agent: 'caller', takesBack: false, input: { to: ['+43 664 1', 'whatsapp:+441712345678'], text: 'Hello' }, twoWays: [], cameIn: null, nobodyReads: [] } satisfies Partial<Approval>
    const unread = [{ path: ['to', '1'], address: '+441712345678', near: ['+491712345678'], phone: { is: 'added' as const, country: 'GB', read: '0171 2345678' } }]
    expect(otherReadings({ ...view, unread }, 'en')).toEqual([{ kind: 'phone', written: '+441712345678', value: '+491712345678', along: [], wanted: { to: ['+43 664 1', 'whatsapp:+491712345678'], text: 'Hello' } }])
  })
})

describe('the telephones below the values', () => {
  const inputFields = { titles: { to: { en: 'To', de: 'An' } }, forms: {} } as unknown as Approval['inputFields']
  const phone = (of: Partial<Approval['phones'][number]> = {}): Approval['phones'][number] => ({ path: ['to'], country: 'DE', kind: 'mobile', isHome: false, from: { by: 'system', title: 'Look up an order' }, ...of })
  const lines = (phones: Approval['phones'], language: Language = 'en') => phonesInWords({ ...textsOf(language), language }, { phones, inputFields })

  test('one of them: its country, what it is, and who has said it', () => {
    expect(lines([phone()])[0]).toEndWith(': telephone, Germany, mobile. The number is from “Look up an order”.')
    expect(lines([phone()], 'de')[0]).toEndWith(': Telefon, Deutschland, mobil. Die Nummer ist aus „Look up an order“.')
    expect(lines([phone({ isHome: true, kind: 'costly', from: { by: 'person', title: null } })])[0]).toEndWith(': telephone, Germany, costs more than an ordinary call. The number says no country, and here it belongs there. A person has written the number.')
    expect(lines([phone({ country: null, kind: null, isHome: true, from: null })])[0]).toEndWith(': telephone, nobody can tell in which country. Nobody in the case has said the number.')
    expect(lines([phone({ country: null, kind: 'satellite', from: { by: 'answer', title: null } })])[0]).toEndWith(': telephone, by satellite, which costs more than an ordinary call. The number stands in an answer to a question.')
  })

  test('two hundred of which the same is to be said are one line', () => {
    const far = Array.from({ length: 200 }, (_, at) => phone({ path: ['to', String(at)], country: 'KM', from: { by: 'others', title: null } }))
    expect(lines([...far, phone({ path: ['to', '200'] })])).toEqual([
      '200 telephones: Comoros, mobile. The numbers stand in what the case began with or in a file of it.',
      expect.stringContaining('telephone, Germany, mobile.'),
    ])
  })

  test('every place where a number can be from has its words, for one and for many', () => {
    for (const by of ['system', 'person', 'answer', 'others', 'package'] as const)
      for (const language of Object.keys(LOCALES) as Language[])
        for (const phones of [[phone({ from: { by, title: null } })], [phone({ from: { by, title: null } }), phone({ path: ['cc'], from: { by, title: null } })]]) expect(lines(phones, language).join()).not.toMatch(/\{\{|inbox\./)
  })
})
