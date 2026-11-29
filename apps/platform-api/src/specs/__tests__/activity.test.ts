/**
 * `onSpecsActivity` registration rules (SPC-01 step 5): one name once, full event names only, a job kind per name
 * that PLT-02 accepts, and sample payloads without a secret. The jobs themselves run in jobs.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { JOB_KIND } from '@nexgile/db'
import { JobRegistry } from '../../jobs/registry.ts'
import { redactSensitiveValues } from '@nexgile/shared/utils/redaction'
import { onSpecsActivity, registerSpecsActivityJobs, specsActivityJobKind, specsActivitySubscribers } from '../activity.ts'
import { registerSpecsJobs, SPECS_PURGE_JOB } from '../jobs.ts'

const added: Array<() => void> = []
const on = (...args: Parameters<typeof onSpecsActivity>) => {
  const off = onSpecsActivity(...args)
  added.push(off)
  return off
}
afterEach(() => {
  for (const off of added.splice(0)) off()
})
const noop = async () => {}

describe('onSpecsActivity', () => {
  test('the names of this plan give valid job kinds: specs.activity.<name>, hyphens written _', () => {
    for (const name of ['work-items.generate', 'pr-sync.backfill', 'pr-sync.link', 'search.index', 'automations']) {
      const kind = specsActivityJobKind(name)
      expect(kind).toBe(`specs.activity.${name.replaceAll('-', '_')}`)
      expect(JOB_KIND.test(kind)).toBe(true)
    }
  })

  test('registers a subscriber with its verbs; the returned function removes it', () => {
    const off = on('unit.one', ['specs.phase.approved', 'specs.spec.created'], noop)
    expect(specsActivitySubscribers().find((s) => s.name === 'unit.one')).toEqual({ name: 'unit.one', kind: 'specs.activity.unit.one', verbs: ['specs.phase.approved', 'specs.spec.created'] })
    off()
    expect(specsActivitySubscribers().find((s) => s.name === 'unit.one')).toBeUndefined()
    // removed, the name can be used again
    on('unit.one', ['specs.spec.created'], noop)
  })

  test('refuses a second registration of a name, and two names that give one job kind', () => {
    on('unit.twice', ['specs.spec.created'], noop)
    expect(() => onSpecsActivity('unit.twice', ['specs.spec.created'], noop)).toThrow('a subscriber named "unit.twice" is already registered')
    on('unit.a-b', ['specs.spec.created'], noop)
    expect(() => onSpecsActivity('unit.a_b', ['specs.spec.created'], noop)).toThrow('give the same job kind specs.activity.unit.a_b')
  })

  test('refuses bad names, no verbs, wildcards and partial event names', () => {
    for (const name of ['', 'Upper', '1st', 'has space', 'trailing.', 'x'.repeat(61), 'a/b']) {
      expect(() => onSpecsActivity(name, ['specs.spec.created'], noop)).toThrow('is not a subscriber name')
    }
    expect(() => onSpecsActivity('unit.none', [], noop)).toThrow('names no verb')
    for (const verb of ['specs.*', 'specs.spec.*', 'spec.created', 'specs.spec', 'other.spec.created', 'specs.Spec.created']) {
      expect(() => onSpecsActivity('unit.bad', [verb], noop)).toThrow('is not a full specs event name')
    }
    expect(specsActivitySubscribers().find((s) => s.name === 'unit.bad' || s.name === 'unit.none')).toBeUndefined()
  })

  test('a registry gets every subscriber kind, also one registered later; sample payloads hold no secret', () => {
    on('unit.early', ['specs.spec.created'], noop)
    const registry = new JobRegistry()
    registerSpecsJobs(registry)
    expect(registry.has('specs.activity.unit.early')).toBe(true)
    expect(registry.has(SPECS_PURGE_JOB)).toBe(true)
    on('unit.later', ['specs.spec.deleted'], noop)
    expect(registry.has('specs.activity.unit.later')).toBe(true)
    // registering again changes nothing
    registerSpecsActivityJobs(registry)
    registerSpecsJobs(registry)
    for (const [kind, def] of registry.entries()) expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
  })
})
