/**
 * CTL-10 (#2390): the table of everybody outside whom an installation talks to, in docs/cloud/single-customer.md, written from the list that the code goes by
 * (apps/platform-api/src/modules/installation/outgoing.ts). `bun scripts/outgoing.ts` writes it; `scripts/__tests__/outgoing.test.ts` fails while it is an old one.
 */
import { join } from 'node:path'
import { OUTGOING_KINDS, type OutgoingKind, PACKAGE_HOSTS } from '@nexgile/platform-client'
import { OUTGOING } from '../apps/platform-api/src/modules/installation/outgoing.ts'

export const GUIDE = join(import.meta.dir, '..', 'docs', 'cloud', 'single-customer.md')
const START = '<!-- outgoing:start (bun scripts/outgoing.ts) -->'
const END = '<!-- outgoing:end -->'

const FROM = { platform: 'the platform', workspace: 'a workspace', browser: "a person's browser" } as const
const AT_FIRST = { on: 'on', off: '**off**', always: 'always on' } as const
/** What the settings do not say. */
const NAMED: Partial<Record<OutgoingKind, string>> = {
  model: 'Settings, AI: the connections of the organisation',
  git_host: 'Settings, Git: the servers that are connected',
  chat: 'Settings, Chat programs',
  push: 'the maker of each device and browser',
  sources: 'whoever connects one',
  addresses: 'whoever writes it down',
  packages: PACKAGE_HOSTS.map((host) => `\`${host}\``).join(', '),
}

export function table(): string {
  const rows = OUTGOING_KINDS.map((kind) => {
    const { to, what, from, atFirst, settings } = OUTGOING[kind]
    const named = [NAMED[kind], ...settings.map((name) => `\`${name}\``)].filter(Boolean).join(', ')
    return `| ${to} | ${what} | ${from.map((one) => FROM[one]).join(', ')} | ${named} | ${AT_FIRST[atFirst]} | ${atFirst === 'always' ? '' : `\`${kind}\``} |`
  })
  return ['| Goes out to | What goes there | Who calls | Who it is | At first | Name for `PLATFORM_OUTGOING_OFF` |', '|---|---|---|---|---|---|', ...rows].join('\n')
}

/** The guide with the table of today. */
export function withTable(guide: string): string {
  const [from, to] = [guide.indexOf(START), guide.indexOf(END)]
  if (from < 0 || to < from) throw new Error(`docs/cloud/single-customer.md has no place for the table: ${START} … ${END}`)
  return `${guide.slice(0, from + START.length)}\n${table()}\n${guide.slice(to)}`
}

if (import.meta.main) {
  const guide = await Bun.file(GUIDE).text()
  const next = withTable(guide)
  if (next !== guide) await Bun.write(GUIDE, next)
  console.log(next === guide ? 'The table of outgoing connections is as the list says.' : 'docs/cloud/single-customer.md: the table of outgoing connections is new.')
}
