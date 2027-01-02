/** Beside what waits for a second person: that nobody could agree yet, and where somebody gets the role. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { NobodyElse, type NobodyElseProps } from '../NobodyElse.tsx'

const BASE = 'http://runtime.test/agents/'
type Others = { roles: string[]; everywhere: boolean | null }

async function said(role: NobodyElseProps['role'], others: Others | null, mine: string[] = ['administrator'], language: Language = 'en'): Promise<{ text: string; link: string | null }> {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const fetch = async (url: string | URL | Request): Promise<Response> => {
    if (String(url).endsWith('/who-else')) return others === null ? Response.json({ error: { code: 'internal', message: 'No.', requestId: 'r-1' } }, { status: 500 }) : Response.json(others)
    return Response.json({ kind: 'person', id: 'ada', name: 'Ada', email: null, areas: [{ id: 'finance', name: 'Finance', roles: mine }] })
  }
  const console = createConsole({ base: BASE, build: '', memory, window, fetch: fetch as ConsoleOptions['fetch'] })
  await Promise.all([console.answers.ask('me.get', undefined), console.answers.ask('people.who_else', { params: { area: 'finance' } })])
  const html = renderToStaticMarkup(
    <ConsoleProvider console={console}>
      <NobodyElse area="finance" role={role} />
    </ConsoleProvider>,
  )
  return { text: html.replaceAll('</p>', ' ').replace(/<[^>]*>/g, '').trim(), link: /href="([^"]*)"/.exec(html)?.[1] ?? null }
}

test('an administrator is led to where somebody gets the role, and an operator hears who can give it', async () => {
  const first = 'So far, nobody else here has the role “Administrator”, so nobody can agree. Whoever gets it through a group counts from the first sign-in.'
  expect(await said('administrator', { roles: ['operator'], everywhere: null })).toEqual({ text: `${first} Give it to somebody else`, link: '/agents/areas/finance/access' })
  expect(await said('operator', { roles: ['administrator'], everywhere: null }, ['operator'])).toEqual({
    text: 'So far, nobody else here has the role “Operator”, so nobody can agree. Whoever gets it through a group counts from the first sign-in. An administrator can give it to somebody else.', link: null,
  })
  expect((await said('operator', { roles: [], everywhere: null }, ['operator'], 'de')).text).toStartWith('Bisher hat hier niemand sonst die Rolle „Betrieb“.')
})

test('what holds in every area needs somebody who administers all of them', async () => {
  const here = await said('everywhere', { roles: ['administrator'], everywhere: false })
  expect(here.text).toStartWith('So far, nobody else is an administrator in every area, so nobody can agree.')
  expect((await said('everywhere', { roles: ['administrator'], everywhere: true })).text).toBe('')
  // the reader does not decide about it either, so the page has nothing to say to them
  expect((await said('everywhere', { roles: [], everywhere: null })).text).toBe('')
})

test('where somebody can agree, or the Runtime does not say, nothing stands there', async () => {
  expect((await said('administrator', { roles: ['administrator'], everywhere: null })).text).toBe('')
  expect((await said('administrator', null)).text).toBe('')
})
