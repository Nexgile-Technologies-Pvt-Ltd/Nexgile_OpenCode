/** What a run has put into knowledge bases: each document with its way, how far it is, and nothing for whoever may not see it. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n/all.ts'
import type { Answer } from '../../api/client.ts'
import type { Language } from '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { KeptInBases, MOST_NAMED } from '../pages/KeptInBases.tsx'

type Kept = NonNullable<Answer<'runs.get'>['knowledge']>[number]
const put = (name: string, title: string | null = name): Kept['documents'][number] => ({ name, title, what: 'put', wasThere: false, why: null })
const kept = (more: Partial<Kept> = {}): Kept => ({ step: 'keep', at: '2026-12-28T08:00:00.000Z', base: 'solutions', baseTitle: 'Solutions', state: 'answers', version: 4, count: 1, documents: [put('4711', 'Printer in Berlin')], mayOpen: true, ...more })

function read(all: Kept[], language: Language = 'en'): { text: string; links: string[] } {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const html = renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <KeptInBases area="finance" kept={all} />
    </ConsoleProvider>,
  )
  return { text: html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), links: [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href!.replaceAll('&amp;', '&')) }
}

test('a document leads to its page, and says since when it is there', () => {
  expect(read([kept()])).toEqual({ text: 'Printer in Berlin in Solutions There since version 4', links: ['/agents/areas/finance/knowledge-bases/solutions/document?name=4711', '/agents/areas/finance/knowledge-bases/solutions'] })
  expect(read([kept()], 'de').text).toBe('Printer in Berlin in Solutions Da seit Version 4')
})

test('one that waits for the owner leads to the version that waits, and one that nobody can open has no way', () => {
  expect(read([kept({ state: 'waits', version: 5 })])).toEqual({ text: 'Printer in Berlin in Solutions Version 5 waits for the owner', links: ['/agents/areas/finance/knowledge-bases/solutions/document?name=4711&version=5', '/agents/areas/finance/knowledge-bases/solutions'] })
  for (const [state, says] of [['reads', 'Is being read'], ['refused', 'The owner said no'], ['unreadable', 'Could not be read'], ['replaced', 'Taken out by somebody before it was there']] as const) {
    expect(read([kept({ state, version: null })])).toEqual({ text: `Printer in Berlin in Solutions ${says}`, links: ['/agents/areas/finance/knowledge-bases/solutions'] })
  }
  expect(read([kept({ state: 'gone', version: null, baseTitle: null })])).toEqual({ text: 'Printer in Berlin in solutions The base was deleted before', links: [] })
})

test('of many the first ones are named, and whoever may not see them hears only how many', () => {
  const many = kept({ count: 200, documents: Array.from({ length: 200 }, (_, at) => put(`d${at}`)) })
  expect(read([many]).text).toBe(`d0 d1 d2 d3 d4 and ${200 - MOST_NAMED} more in Solutions There since version 4`)
  expect(read([kept({ count: 200, documents: [], mayOpen: false, baseTitle: null })])).toEqual({ text: '200 documents in solutions There since version 4', links: [] })
})

test('one that is taken out has no way, and a title that turns its words around is shown as it is', () => {
  expect(read([kept({ documents: [{ ...put('4711', 'Printer'), what: 'remove' }] })]).text).toBe('“Printer” taken out in Solutions Out since version 4')
  expect(read([kept({ documents: [put('4711', 'a\u202Efdp.exe')] })]).text).not.toContain('\u202E')
})
