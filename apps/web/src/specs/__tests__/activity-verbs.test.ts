/**
 * Recent activity has a sentence for everything the platform writes into a project's feed. A verb without one read
 * "Alice made a change", as every comment, work item, export and test run once did.
 *
 * `recordSpecsEvent` is the one way into the feed, so every audit action of Specs that is named in a file which calls it
 * needs a sentence. Such a file may also write actions into the audit log alone: those are listed here.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { VERB_KEYS } from '../components/ActivityList'
import { en } from './fixtures'

const PLATFORM = join(import.meta.dir, '../../../../platform-api/src')

/** Written to the audit log only: things of the organisation, sources of Knowledge, and security findings. */
const AUDIT_ONLY = /^specs\.(?:approval_template|finding|findings|org_template|org_term|repository_name_rule|repository_template|security_contacts)\./
const KNOWLEDGE_IN_FEED = new Set(['specs.knowledge.file_added', 'specs.knowledge.file_changed', 'specs.knowledge.file_filed'])
/** Said by `programmeKey`, which reads the entry's data. */
const BY_DATA = /^specs\.programme(?:_release)?\./

function verbsOfTheFeed(): string[] {
  const actions = new Set([...readFileSync(join(PLATFORM, 'audit/catalogue.ts'), 'utf8').matchAll(/^ {2}'(specs\.[a-z0-9_]+\.[a-z0-9_]+)':/gm)].map(m => m[1]!))
  const verbs = new Set<string>()
  for (const path of readdirSync(PLATFORM, { recursive: true }) as string[]) {
    if (!path.endsWith('.ts') || path.includes('__tests__') || path.endsWith('.test.ts')) continue
    const source = readFileSync(join(PLATFORM, path), 'utf8')
    if (!source.includes('recordSpecsEvent')) continue
    for (const [, verb] of source.matchAll(/'(specs\.[a-z0-9_]+\.[a-z0-9_]+)'/g)) if (actions.has(verb!)) verbs.add(verb!)
  }
  return [...verbs].filter(verb => !AUDIT_ONLY.test(verb) && !BY_DATA.test(verb) && (!verb.startsWith('specs.knowledge.') || KNOWLEDGE_IN_FEED.has(verb))).sort()
}

describe('the sentences of recent activity', () => {
  test('every verb the feed can hold has one', () => {
    const verbs = verbsOfTheFeed()
    expect(verbs.length).toBeGreaterThan(300)
    expect(verbs.filter(verb => !VERB_KEYS[verb]), 'add the sentence to VERB_KEYS in ActivityList.tsx').toEqual([])
  })

  test('each names a string that exists', () => {
    expect(Object.values(VERB_KEYS).filter(key => en(key) === key)).toEqual([])
  })

  test('a source that changed, or that still holds, is not called a file or lines of code: it may be a row of a table, a frame or a measurement', () => {
    const said = [VERB_KEYS['specs.source.changed']!, VERB_KEYS['specs.source.confirmed']!, 'web.notifications.email.specs.source.changed.body_one', 'web.notifications.email.specs.source.changed.body_other', 'web.notifications.types.specs.source.changed.description']
    for (const key of said) {
      expect(en(key)).toMatch(/\bsource\b/i)
      expect(en(key)).not.toMatch(/\bfiles?\b|lines of code/i)
    }
    // only a knowledge file is withdrawn or ends, so these words may name it
    expect(en('web.notifications.email.specs.source.changed.withdrawnBody_one')).toMatch(/^A file was withdrawn/)
  })
})
