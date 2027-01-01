/** The page where a connection is set up says which rights are needed (`rightsThere`). It has to be what the Runtime then asks for, for every system of the catalogue. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { rightsIn, rightsNeeded, rightsThere } from '@nexgile/agent-connectors/rights'
import { exampleSettings, waysOf } from '@nexgile/agent-connectors/settings'
import { openApp } from '../settings.ts'

const ALL = Object.values(APPS)
const agreeing = ALL.flatMap((app) => waysOf(app).filter((way) => way === 'area' || way === 'person').map((way) => ({ id: app.id, way, app })))

test.each(agreeing)('$id, $way: whoever agrees is asked for exactly the rights that the page names', ({ app, way }) => {
  const { [way as 'area']: asks } = openApp(exampleSettings(app, way))!.sign_in as unknown as { area: { scope?: string; optional?: { rights: string[] } } }
  const inScope = [...rightsIn(asks.scope ?? ''), ...(asks.optional?.rights ?? [])]
  const there = rightsThere(app, way)
  if (app.sign_in.consent!.asks_rights === false) return void expect([there?.how, inScope.filter((one) => there?.rights.includes(one))]).toEqual(['given', []])
  if (app.sign_in.consent!.scope?.includes('${')) return void expect([there?.how, there?.rights]).toEqual(['asked', rightsNeeded(app)])
  if (inScope.length === 0) return void expect(there).toBeNull()
  expect(there!.how).toBe('asked')
  // a right of another interface of the same vendor is asked for with a token of its own, and the page names it too
  const elsewhere = there!.rights.filter((one) => !inScope.includes(one))
  expect([inScope.filter((one) => !there!.rights.includes(one)), elsewhere.length > 0 && app.own_tokens === undefined]).toEqual([[], false])
})

describe('what stands on the page for the other ways', () => {
  test('a key: its rights, unless it may do all that its owner may. A program: the ones that whoever registers it gives', () => {
    for (const app of ALL) for (const way of waysOf(app)) {
      const there = rightsThere(app, way)
      const needed = rightsNeeded(app, undefined, { isProgram: way !== 'key' })
      if (way === 'key') expect([app.id, there]).toEqual([app.id, app.sign_in.key!.rights === 'all' || needed.length === 0 ? null : { how: 'of_key', rights: needed }])
      if (way === 'program' || way === 'certificate') expect([app.id, there]).toEqual([app.id, app.acts_for !== undefined || needed.length === 0 ? null : { how: 'given', rights: needed }])
      if (way === 'none' || way === 'channel' || way === 'service_account') expect(there).toBeNull()
    }
  })
  test('only what the area allows: one action of many needs few rights', () => {
    const jira = APPS.jira!
    expect(rightsThere(jira, 'area', { actions: new Set(['read-issue']), starts: new Set() })).toEqual({ how: 'asked', rights: ['offline_access', 'read:jira-user', 'read:jira-work'] })
    expect(rightsThere(jira, 'area')!.rights.length).toBeGreaterThan(8)
    expect(rightsThere(APPS['microsoft-365']!, 'program', { actions: new Set(['find-mails']), starts: null })).toBeNull()
  })
})
