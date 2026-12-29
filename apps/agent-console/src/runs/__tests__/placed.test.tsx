/** Where the files of a run went: which lines stand there, what they say in both languages, and which of them lead somewhere. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n/all.ts'
import type { Language } from '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { PlacedFiles } from '../pages/PlacedFiles.tsx'
import { placedFiles } from '../placed.ts'
import { timesIn } from '../times.ts'
import type { RunEventView } from '../types.ts'

const DAY = '2026-12-28'
/** One a minute, from 09:10 in Berlin on. */
const record = (...events: RunEvent[]): RunEventView[] => events.map((event, at) => ({ number: at + 1, at: `${DAY}T08:${10 + at}:00.000Z`, actor: { kind: 'system' }, event, values: 'shown' }))
const asked = (requestKey: string, kind: 'action' | 'read' = 'action'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step: 'put', tool: { kind, id: 'put-letter' }, agentId: null, forPerson: null, input: {}, undoes: null })
const done = (requestKey: string): RunEvent => ({ type: 'action.done', v: 1, requestKey, receipt: 'r', output: null, allowedBy: [], saw: null })
const sent = (requestKey: string, name = 'Letter.docx'): RunEvent => ({ type: 'file.sent', v: 1, requestKey, connection: 'freight', file: 'file-1', name, mediaType: 'application/pdf', size: 10, digest: 'd' })
type Place = Extract<RunEvent, { type: 'file.placed' }>
const place = (more: Partial<Place> = {}): Place => ({ type: 'file.placed', v: 1, requestKey: 'put', connection: 'contracts', kind: 'sharepoint', file: 'file-1', there: '01A', folder: 'Claims/2026', table: null, record: null, name: 'Letter.docx', address: 'https://acme.example.com/Letter.docx', isNew: true, ...more })
const beside = (more: Partial<Place> = {}): Place => place({ requestKey: 'tell', connection: 'tickets', kind: 'servicenow', there: '0b', folder: null, table: 'incident', record: 'INC0012', address: 'https://acme.example.com/incident', ...more })
const gone = (there: string, connection = 'contracts'): RunEvent => ({ type: 'file.taken_away', v: 1, requestKey: 'undo', connection, kind: 'sharepoint', there })

function read(events: RunEventView[], language: Language = 'en'): { lines: string[]; links: string[] } {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const html = renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <PlacedFiles events={events} times={timesIn(language, 'Europe/Berlin', `${DAY}T00:00:00Z`, `${DAY}T23:00:00Z`)} />
    </ConsoleProvider>,
  )
  const plain = (text: string): string => text.replace(/<[^>]*>/g, '').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  return { lines: [...html.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map(([, text]) => plain(text!)), links: [...html.matchAll(/<a href="([^"]*)"[^>]*aria-label="([^"]*)"/g)].map(([, href, label]) => `${label} -> ${href}`) }
}

test('a folder, a ticket and a system that says no more, in the order in which they went', () => {
  const events = record(asked('put'), place(), done('put'), asked('tell'), beside(), done('tell'), asked('send'), sent('send'), done('send'))
  expect(read(events)).toEqual({
    lines: [
      'Put into SharePoint, folder Claims/2026, on 28 Dec 2026, 09:11', 'Letter.docx · contracts', 'Added to ticket INC0012 in ServiceNow, on 28 Dec 2026, 09:14', 'Letter.docx · tickets',
      'Sent to freight, on 28 Dec 2026, 09:18', 'Letter.docx',
    ],
    links: ['Open Letter.docx in SharePoint -&gt; https://acme.example.com/Letter.docx', 'Open Letter.docx in ServiceNow -&gt; https://acme.example.com/incident'].map((text) => text.replace('-&gt;', '->')),
  })
  expect(read(events, 'de').lines).toEqual([
    'Abgelegt in SharePoint, Ordner Claims/2026, am 28. Dez. 2026, 09:11', 'Letter.docx · contracts', 'Angehängt an das Ticket INC0012 in ServiceNow, am 28. Dez. 2026, 09:14', 'Letter.docx · tickets',
    'Geschickt an freight, am 28. Dez. 2026, 09:18', 'Letter.docx',
  ])
})

test('of today it says the hour alone', () => {
  const now = new Date()
  const [event] = record(place())
  expect(read([{ ...event!, at: now.toISOString() }]).lines[0]).toMatch(/^Put into SharePoint, folder Claims\/2026, at \d\d:\d\d$/)
})

test('the folder of the connection itself, another table, and a name that was there before', () => {
  expect(read(record(place({ folder: '/', isNew: false }), beside({ table: 'change_request', record: 'CHG7' }))).lines).toEqual([
    'Put into SharePoint, on 28 Dec 2026, 09:10', 'Letter.docx · contracts · one with this name was there before', 'Added to CHG7 (change_request) in ServiceNow, on 28 Dec 2026, 09:11', 'Letter.docx · tickets',
  ])
  expect(read(record(place({ kind: 'sftp', connection: 'archive', address: null }))).lines).toEqual(['Put into archive, folder Claims/2026, on 28 Dec 2026, 09:10', 'Letter.docx'])
})

test('what was taken away again is said, and leads nowhere', () => {
  const { lines, links } = read(record(place(), beside(), gone('01A')))
  expect(lines).toEqual(['Put into SharePoint, folder Claims/2026, on 28 Dec 2026, 09:10', 'Letter.docx · contracts', 'Taken away again on 28 Dec 2026, 09:12', 'Added to ticket INC0012 in ServiceNow, on 28 Dec 2026, 09:11', 'Letter.docx · tickets'])
  expect(links).toHaveLength(1)
  // the same number over there in another system is another file, and it can be put there once more
  expect(placedFiles(record(place(), gone('01A', 'others'))).map(({ goneAt }) => goneAt)).toEqual([null])
  expect(placedFiles(record(place(), gone('01A'), place())).map(({ goneAt }) => goneAt)).toEqual([null])
})

test('a system that fetches the file by itself: whether it has done so, and that the link of one that has not opens nothing any more', () => {
  const link = (until: string): RunEvent => ({ ...(sent('send') as Extract<RunEvent, { type: 'file.sent' }>), until })
  const fetched = (file = 'file-1', requestKey = 'send'): RunEvent => ({ type: 'file.fetched', v: 1, requestKey, connection: 'freight', file })
  const [soon, over] = [new Date(Date.now() + 60_000).toISOString(), '2026-12-28T08:20:00Z']
  const said = (language: Language, ...events: RunEvent[]) => read(record(asked('send'), ...events), language).lines[0]
  expect(said('en', link(over), done('send'), fetched())).toBe('Fetched by freight, on 28 Dec 2026, 09:13')
  // before the answer to the call, and once more after it: the last time stands there
  expect(said('en', link(over), fetched(), done('send'), fetched())).toBe('Fetched by freight, on 28 Dec 2026, 09:14')
  expect(said('en', link(soon), done('send'))).toBe('Link given to freight, on 28 Dec 2026, 09:12. It has not fetched the file yet')
  expect(said('en', link(over), done('send'))).toBe('Link given to freight, on 28 Dec 2026, 09:12. It has not fetched the file, and the link opens nothing any more')
  // another file of the call, and another call
  expect(said('en', link(over), done('send'), fetched('file-2'), fetched('file-1', 'other'))).toContain('It has not fetched the file')
  expect(said('de', link(over), done('send'), fetched())).toBe('Abgeholt von freight, am 28. Dez. 2026, 09:13')
  expect(said('de', link(soon), done('send'))).toBe('Link an freight gegeben, am 28. Dez. 2026, 09:12. Die Datei ist noch nicht abgeholt')
})

test('only what has arrived stands there: not a file of a read, not one whose action failed, and each file once', () => {
  expect(placedFiles(record(asked('compare', 'read'), sent('compare'), done('compare'), asked('send'), sent('send')))).toEqual([])
  expect(placedFiles(record(asked('put'), sent('put'), place(), done('put'))).map(({ kind }) => kind)).toEqual(['sharepoint'])
  // the next version of the same file, by a second round of the step
  expect(placedFiles(record(place(), beside(), place({ requestKey: 'put/2', isNew: false }))).map(({ connection, isNew }) => [connection, isNew])).toEqual([['tickets', true], ['contracts', false]])
  expect(read([])).toEqual({ lines: [], links: [] })
})

test('whoever may not see the values reads the system and the time, and a name from outside leads nowhere else', () => {
  const hidden = { name: '', there: '', folder: null, record: null, address: null }
  expect(read(record(place(hidden), beside(hidden)))).toEqual({ lines: ['Put into SharePoint, on 28 Dec 2026, 09:10', 'contracts', 'Put into ServiceNow, on 28 Dec 2026, 09:11', 'tickets'], links: [] })
  expect(read(record(place({ address: 'javascript:alert(1)' }), place({ there: '2', address: 'http://acme.example.com/x' }))).links).toEqual([])
  expect(read(record(place({ folder: 'a\u202eb', name: 'x\u200b.pdf' }))).lines).toEqual(['Put into SharePoint, folder a[U+202E]b, on 28 Dec 2026, 09:10', 'x[U+200B].pdf · contracts'])
})
