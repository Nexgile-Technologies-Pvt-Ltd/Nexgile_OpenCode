/**
 * What a line of a project's history is about has its name in the line, or a reason why not: a new kind of thing that is written into the feed has
 * to be decided here. (The names themselves, and who may read them: `activity-names.integration.ts`.)
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUDIT_ACTIONS } from '../../audit/catalogue.ts'
import { TOLD_IN_PROJECT } from '../../audit/project-feed.ts'
import { NAMED_TYPES, UNNAMED } from '../activity-about.ts'

const SRC = join(import.meta.dir, '../..')
const TYPE = /\bobjectType: (?:'([a-z_]+)'|[^,\n{}]*\? '([a-z_]+)' : '([a-z_]+)')/g

/** The kinds of things that the code writes into the feed: those of the events, and the targets of the audit log's actions that the feed tells too. */
function typesOfTheFeed(): Map<string, string[]> {
  const types = new Map<string, string[]>()
  for (const path of readdirSync(SRC, { recursive: true }) as string[]) {
    if (!path.endsWith('.ts') || path.includes('__tests__') || path.endsWith('.test.ts')) continue
    const source = readFileSync(join(SRC, path), 'utf8')
    if (!source.includes('recordSpecsEvent(')) continue
    for (const [, ...found] of source.matchAll(TYPE)) for (const type of found) if (type) types.set(type, [...(types.get(type) ?? []), path])
  }
  for (const action of Object.keys(TOLD_IN_PROJECT) as Array<keyof typeof AUDIT_ACTIONS>) {
    const { targetType } = AUDIT_ACTIONS[action]
    if (targetType !== null) types.set(targetType, [action])
  }
  return types
}

describe('what a line of the history is about', () => {
  test('each kind of thing has its name read, or a reason why it has none', () => {
    const types = typesOfTheFeed()
    expect(types.size).toBeGreaterThan(40)
    const undecided = [...types].filter(([type]) => !NAMED_TYPES.includes(type) && !Object.hasOwn(UNNAMED, type)).map(([type, paths]) => `${type} (${paths[0]})`)
    expect(undecided.sort(), 'add it to NAMED in activity-about.ts, or to UNNAMED with the reason').toEqual([])
  })

  test('nothing is in both lists, and each reason says something', () => {
    expect(NAMED_TYPES.filter((type) => Object.hasOwn(UNNAMED, type))).toEqual([])
    for (const [type, reason] of Object.entries(UNNAMED)) expect([type, reason.length > 10]).toEqual([type, true])
  })
})
