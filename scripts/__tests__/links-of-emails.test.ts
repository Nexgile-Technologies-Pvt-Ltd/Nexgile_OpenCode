import { expect, test } from 'bun:test'
import { mayOpen, PAGES } from '../../apps/agent-console/src/pages/index.ts'
import { pathAtWork, placeOf } from '../../apps/agent-console/src/state/address.ts'
import { baseLink, inboxLink, LINKS } from '../../packages/agent-runtime/src/people/mail/outbox.ts'

const AT = 'https://agents.example.com/agents/'
const ID = '0b6ec6a4-6a3c-4d55-9f0e-3a3b1a0c2f11'
const FEATURES = ['quality', 'knowledge', 'files', 'chat'] as const

/** What the emails of the Runtime link to, with the role of whoever gets each. The Runtime does not know the pages of the Console, and the Console not the emails, so this stands here. */
const ALL: readonly (readonly [string, string, string, string])[] = [
  ['everything that waits', inboxLink(AT, 'finance'), 'approver', 'inbox'],
  ['one approval', inboxLink(AT, 'finance', ID), 'approver', 'inbox'],
  ['a knowledge base', baseLink(AT, 'finance', 'handbook'), 'operator', 'knowledge-bases'],
  ['the sources of a knowledge base', `${baseLink(AT, 'finance', 'handbook')}/sources`, 'operator', 'knowledge-bases'],
  ...Object.entries(LINKS).map(([about, link]) => [about, link(AT, 'finance', about === 'harm' ? `run:${ID}` : ID), 'operator', { stop: 'agents', map: 'sources', page: 'pages', harm: 'runs', round: 'quality', case_set: 'quality', start_list: 'starts' }[about]!] as const),
  ['a text that did not get in', LINKS.harm!(AT, 'finance', `file:${ID}`), 'operator', ''],
]

test.each(ALL)('an email about %s opens a page that is there, for whoever gets it', (_, link, role, path) => {
  const { pathname } = new URL(link)
  const place = placeOf(pathname, '/agents/')
  expect(place).toMatchObject({ kind: 'area', area: 'finance', page: path })
  const page = PAGES.find((one) => (path === '' ? true : one.path === path))
  expect(page && mayOpen(page, { roles: [role], features: [...FEATURES] })).toBe(true)
})

test('whoever works on the pages for employees gets to the same thing there', () => {
  const own = (link: string) => pathAtWork(new URL(link).pathname.replace(/^\/agents/, ''), 'finance')
  expect(own(inboxLink(AT, 'finance', ID))).toBe(`work/finance/cases/asked/${ID}`)
  expect(own(inboxLink(AT, 'finance'))).toBe('work/finance/cases/asked')
})
