/** An agent is tried in an area for tests, and somebody outside of the company would get it for real (docs/agents/only-a-test.md): what stands beside the buttons, and "No, send it to me". */
import { expect, test } from 'bun:test'
import { realPeopleWords, type RealPeople } from '@nexgile/agent-spec/tests-reach'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { PagesForTests } from '../../ui/ForTests.tsx'
import { HowReal } from '../pages/HowReal.tsx'
import { RealNow, ToMe } from '../pages/RealNow.tsx'
import { isForReal } from '../read-first.ts'
import { realNow, toMeIn } from '../real-people.ts'
import { askerOf } from '../asker.ts'
import { loadTexts, textsOf } from '../../i18n/index.ts'

const [ANNA, BEN, MIA] = ['anna@lampworld.com', 'ben@agency.com', 'mia@acme.com']
const TEXT = { subject: 'Your lamps', text: 'On their way.' }
type View = Parameters<typeof toMeIn>[0]
const view = (input: object, real: Partial<RealPeople>, more: Partial<View> = {}): View => ({
  agent: 'desk', takesBack: false, input: { ...TEXT, ...input },
  checks: [{ name: 'a test for real people', reason: realPeopleWords({ at: [], inPackage: false, answers: false, everybody: false, ...real }), isAway: false, judged: null }], ...more,
}) as View

function read(one: View, language: Language = 'en', realSystem?: string): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <PagesForTests value>
        <RealNow view={one} />
        <HowReal view={{ ...one, ...(realSystem && { realSystem }) }} />
        <ToMe view={one} mine={MIA} isOff={false} about="deed" onSend={() => {}} />
      </PagesForTests>
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('beside the yes stands who would get it, as it stands in the request, and no longer that this is no real work', () => {
  const both = view({ to: [ANNA, MIA], cc: [BEN] }, { at: ['/to/0', '/cc/0'] })
  expect(read(both)).toBe(`After a yes this goes out for real This area is for tests. But this would go to: ${ANNA}; ${BEN} No, send it to me (${MIA})`)
  expect(read(both, 'en', 'mail')).not.toContain('nothing says that the system')
  expect(read(both, 'de')).toBe(`Nach einem Ja geht das wirklich hinaus Dieser Bereich ist für Tests da. Aber das ginge an: ${ANNA}; ${BEN} Nein, an mich senden (${MIA})`)
  expect(read(view({}, { answers: true }))).toEndWith('to: whoever is answered')
  expect(read(view({}, { inPackage: true, everybody: true }))).toEndWith('to: an address that stands in the package; everybody who can read it')
  // somebody who does not see the values
  expect(read(view({}, { at: ['/to/0'] }))).toEndWith('to: somebody outside of the company')
  expect(read({ ...both, checks: [] })).toBe('This area is for tests, not for real work.')
  // the buttons wait until the notice stands there
  expect([isForReal(both), isForReal({ ...both, checks: [] })]).toEqual([true, false])
})

test('many are not all named', () => {
  const to = Array.from({ length: 12 }, (_, at) => `customer${at}@lampworld.com`)
  const many = view({ to }, { at: to.map((_, at) => `/to/${at}`) })
  expect(read(many)).toEndWith('customer9@lampworld.com; and others')
  expect(toMeIn(many, MIA)).toBeNull()
})

test('with one press the agent sends it to whoever decides: each address of somebody outside is theirs then, once in a list', () => {
  expect(toMeIn(view({ to: [ANNA], cc: [] }, { at: ['/to/0'] }), MIA)).toEqual({ ...TEXT, to: [MIA], cc: [] })
  expect(toMeIn(view({ to: [ANNA, BEN] }, { at: ['/to/0', '/to/1'] }), MIA)).toEqual({ ...TEXT, to: [MIA] })
  expect(toMeIn(view({ to: [MIA, ANNA, 'leo@acme.com'] }, { at: ['/to/1'] }), MIA)).toEqual({ ...TEXT, to: [MIA, 'leo@acme.com'] })
  expect(toMeIn(view({ to: `Anna Hill <${ANNA}>` }, { at: ['/to'] }), MIA)).toEqual({ ...TEXT, to: MIA })
  expect(toMeIn(view({ people: [{ name: 'Anna', mail: ANNA }] }, { at: ['/people/0/mail'] }), MIA)).toEqual({ ...TEXT, people: [{ name: 'Anna', mail: MIA }] })
})

test('there is no such press where it would not help: no agent, no address of theirs, a telephone, an answer, everybody', () => {
  const one = view({ to: [ANNA] }, { at: ['/to/0'] })
  expect(toMeIn(one, null)).toBeNull()
  for (const other of [{ ...one, agent: null }, { ...one, takesBack: true }, { ...one, checks: [] }] as View[]) expect(toMeIn(other, MIA)).toBeNull()
  expect(toMeIn(view({ to: '+49 170 1234567' }, { at: ['/to'] }), MIA)).toBeNull()
  for (const real of [{ answers: true }, { everybody: true }, { inPackage: true }]) expect(toMeIn(view({ to: [ANNA] }, { at: ['/to/0'], ...real }), MIA)).toBeNull()
  // the value of a hidden address, and a field that is gone
  expect(toMeIn(view({ to: ['[email 1]'] }, { at: ['/to/0'] }), MIA)).toBeNull()
  expect(toMeIn(view({}, { at: ['/to/0'] }), MIA)).toBeNull()
  expect(realNow({ checks: [{ name: 'a test for real people', reason: 'Something else.', isAway: false, judged: null }] as View['checks'], input: {} })).toBeNull()
})

test('in a list it says why a person is asked', async () => {
  const names = {} as Parameters<typeof askerOf>[2]
  await Promise.all([loadTexts('en'), loadTexts('de')])
  expect([askerOf(textsOf('en'), 'test-check', names), askerOf(textsOf('de'), 'test-check', names)]).toEqual([
    'This is an area for tests, and somebody outside of the company would get this for real. So a person decides.',
    'Das ist ein Testbereich, und jemand außerhalb des Unternehmens bekäme das wirklich. Deshalb entscheidet ein Mensch.',
  ])
})
