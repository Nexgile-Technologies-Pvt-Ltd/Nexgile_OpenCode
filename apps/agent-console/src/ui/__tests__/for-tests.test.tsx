/** An area for tests says so beside its name and in every list of areas, and an area for real work says nothing. The pages themselves: `e2e/for-tests.e2e.ts`. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Frame } from '../../shell/Frame.tsx'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { HowReal } from '../../inbox/pages/HowReal.tsx'
import { NoRealWork, PagesForTests } from '../ForTests.tsx'

const area = (id: string, isForTests?: true): AreaOfMe => ({ id, name: id[0]!.toUpperCase() + id.slice(1), roles: ['approver'], sees: { starts: true, runs: true }, features: [], ...(isForTests && { isForTests }) })
const [REAL, TRIES] = [area('finance'), area('tryout', true)]

function read(of: ReactNode, language: Language = 'en'): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/areas/finance/inbox', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const console = createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window, fetch: async () => Response.json({}) } as ConsoleOptions)
  return renderToStaticMarkup(<ConsoleProvider console={console}>{of}</ConsoleProvider>)
}
const frame = (areas: AreaOfMe[], open: AreaOfMe | null, language?: Language): string => read(<Frame me={{ id: 'p1', name: 'Mia', areas }} area={open} page="inbox">-</Frame>, language).replace(/<nav.*<\/nav>/s, '')

test('beside the only area of a person, and beside the choice of several, in both languages', () => {
  expect(frame([TRIES], TRIES)).toContain('>Test area</span>')
  expect(frame([REAL, TRIES], TRIES)).toMatch(/<option value="finance">Finance<\/option><option value="tryout" selected="">Tryout \(Test area\)<\/option>.*title="This area is for tests, not for real work\."/s)
  expect(frame([REAL, TRIES], TRIES, 'de')).toMatch(/Tryout \(Testbereich\)<\/option>.*>Testbereich<\/span>/s)
})

test('nothing of it beside an area for real work, or before somebody has chosen one', () => {
  expect(frame([REAL], REAL)).not.toMatch(/test area|for tests/i)
  for (const open of [REAL, null]) expect(frame([REAL, TRIES], open).replace('Tryout (Test area)', '')).not.toMatch(/test area|for tests/i)
})

test('beside a button, only on the pages of such an area', () => {
  expect(read(<PagesForTests value><NoRealWork /></PagesForTests>)).toContain('This area is for tests, not for real work.')
  expect([read(<PagesForTests value={false}><NoRealWork /></PagesForTests>), read(<NoRealWork />)]).toEqual(['', ''])
})

test('beside each yes: a system that nobody has called one for tests is named, and then nobody reads that it is no real work', () => {
  const beside = (system?: string, isForTests = true) => read(<PagesForTests value={isForTests}><HowReal view={{ checks: [], ...(system !== undefined && { realSystem: system }) }} /></PagesForTests>)
  expect(beside('ledgerly')).toContain('nothing says that the system behind “ledgerly” is one for tests too: after a yes it can happen for real.')
  expect(beside('ledgerly')).not.toContain('not for real work')
  expect(beside()).toContain('This area is for tests, not for real work.')
  expect(beside(undefined, false)).toBe('')
})
