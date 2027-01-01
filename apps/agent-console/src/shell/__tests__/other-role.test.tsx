/** What somebody reads who opens the address that a colleague sent them: which role a page is for, as whom they are signed in, and nothing about what they may not see. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { type AreaOfMe, maySee, PAGES } from '../../pages/index.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { OtherRole } from '../OtherRole.tsx'
import { SignedInAs } from '../SignedInAs.tsx'
import { rolesFor } from '../roles-for.ts'

const ME = { kind: 'person', id: 'p1', name: 'Mia', email: 'mia@acme.test', areas: [] }
const pageOf = (path: string) => PAGES.find((page) => page.path === path)!
const area = (more: Partial<AreaOfMe> = {}): AreaOfMe => ({ id: 'finance', name: 'Finance', roles: ['approver'], sees: { starts: true, runs: true }, features: ['organization_rules', 'memory', 'programs'], ...more })

async function read(of: ReactNode, { language = 'en', isSignedIn = true, areas = [] }: { language?: Language; isSignedIn?: boolean; areas?: AreaOfMe[] } = {}): Promise<string> {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/areas/finance/evidence', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const console = createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window, fetch: async () => Response.json({ ...ME, areas }) } as ConsoleOptions)
  if (isSignedIn) await console.answers.ask('me.get', undefined)
  return renderToStaticMarkup(<ConsoleProvider console={console}>{of}</ConsoleProvider>).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replaceAll('&quot;', '"').trim()
}

test('the roles for a page: each one that the Runtime lets in, the one that may change the most at the end, and none when its part is off', () => {
  expect(rolesFor(pageOf('evidence'), area())).toEqual(['auditor', 'administrator'])
  expect(rolesFor(pageOf('memory'), area({ features: [] }))).toEqual(['operator', 'auditor'])
  // a part of it has a switch and roles of its own
  expect([rolesFor(pageOf('programs'), area()), rolesFor(pageOf('programs'), area({ features: ['organization_rules'] }))]).toEqual([['builder', 'operator', 'auditor', 'administrator'], ['builder', 'operator', 'auditor', 'administrator']])
  expect(rolesFor(pageOf('evidence'), area({ features: [] }))).toEqual([])
  // whoever can have any of them sees the page with it
  const features = PAGES.flatMap(({ feature }) => feature ?? []).flat()
  for (const page of PAGES) for (const role of rolesFor(page, area({ features }))) expect([page.path, role, maySee(page, [role]) || (page.or !== undefined && maySee(page.or, [role]))]).toEqual([page.path, role, true])
})

test('somebody with another role reads which page it is, for which role, which one they have, and whom to ask', async () => {
  const me = { name: 'Mia', email: 'mia@acme.test' }
  expect(await read(<OtherRole area={area()} me={me} wanted={pageOf('evidence')} />)).toBe(
    'Your role does not show this page The page “Evidence” is for people with the role “Auditor” or “Administrator” in the area “Finance”. You have another role there: “Approver”. If you need the page for your work, ask an administrator of the area for a role, and tell them as whom you are signed in: mia@acme.test')
  expect(await read(<OtherRole area={area({ roles: ['approver', 'finance-lead'] })} me={{ ...me, email: null }} wanted={pageOf('requests')} />, { language: 'de' })).toBe(
    'Ihre Rolle zeigt diese Seite nicht Die Seite „Anfragen von Personen“ ist für Personen mit der Rolle „Betrieb“ oder „Prüfung“ im Bereich „Finance“. Sie haben dort andere Rollen: „Freigabe“ und „finance lead“. Wenn Sie die Seite für Ihre Arbeit brauchen, bitten Sie jemanden aus der Verwaltung des Bereichs um eine Rolle, und sagen Sie, als wer Sie angemeldet sind: Mia')
})

test('what is not there, or not for them, says as whom they are signed in, and for which roles it is when the Runtime refuses it', async () => {
  const as = 'You are signed in as mia@acme.test. If somebody sent you this address, tell them what you read here.'
  expect(await read(<SignedInAs />)).toBe(as)
  // nothing that they have the role for, and nobody who is not signed in
  expect(await read(<SignedInAs roles={['builder', 'approver']} />, { areas: [area()] })).toBe(as)
  expect(await read(<SignedInAs roles={['auditor', 'operator']} />, { areas: [area()] })).toBe(`It is for people with the role “Operator” or “Auditor”. ${as}`)
  expect(await read(<SignedInAs roles={['auditor']} />, { areas: [area()], isSignedIn: false })).toBe('')
})
