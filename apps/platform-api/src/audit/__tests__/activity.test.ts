/**
 * The activity feed's rules without a database (PLT-10 step 10): every catalogue activity verb has a summary schema
 * and the catalogue's samples give valid summaries holding only display fields; titles are cut safely; the
 * visibility registry refuses bad types and repeats; the visibility condition is built from the registered rules
 * with the viewer's id as a value, never as text. The SQL itself runs in test/activity.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { FragmentTag, SqlFragment } from '@nexgile/db'
import { ACTIVITY_VERBS, activityVisibilityTypes, cutTitle, isActivityVerb, registerActivityVisibility, resourceVisibility, summaryFromDetails } from '../activity.ts'
import { AUDIT_ACTIONS } from '../catalogue.ts'

/** A fragment tag that records what it was given, so the condition's shape can be read. */
interface Recorded {
  text: string
  values: unknown[]
}
const recordingTag: FragmentTag = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = strings[0] ?? ''
  const flat: unknown[] = []
  values.forEach((v, i) => {
    if (v && typeof v === 'object' && 'text' in (v as object)) {
      text += `[${(v as Recorded).text}]`
      flat.push(...(v as Recorded).values)
    } else {
      text += '$'
      flat.push(v)
    }
    text += strings[i + 1] ?? ''
  })
  return { text, values: flat } as unknown as SqlFragment
}) as FragmentTag

describe('verbs and summaries', () => {
  test('every activity verb of the catalogue has a summary schema, and each sample gives a valid summary', () => {
    for (const [action, spec] of Object.entries(AUDIT_ACTIONS)) {
      const activity = (spec as { activity?: { verb: string } }).activity
      if (!activity) continue
      expect([action, isActivityVerb(activity.verb)]).toEqual([action, true])
      const verb = activity.verb as keyof typeof ACTIVITY_VERBS
      const summary = summaryFromDetails(verb, spec.sample as Record<string, unknown>)
      expect([action, ACTIVITY_VERBS[verb].safeParse(summary).success]).toEqual([action, true])
    }
  })

  test("a summary keeps only the verb's display fields (org.updated keeps fields, not the slug change)", () => {
    expect(summaryFromDetails('org.updated', { fields: ['name', 'slug'], slug: { from: 'a', to: 'b' } })).toEqual({ fields: ['name', 'slug'] })
    expect(summaryFromDetails('member.role_changed', { from: 'viewer', to: 'editor', extra: 1 })).toEqual({ from: 'viewer', to: 'editor' })
    expect(summaryFromDetails('org.transferred', { from_user_id: 'x', previous_role: 'admin' })).toEqual({})
  })

  test('summary schemas are strict and bound their strings (a title over 200 characters, an unknown key, content)', () => {
    expect(ACTIVITY_VERBS['thread.finished'].safeParse({ title: 'x'.repeat(201) }).success).toBe(false)
    expect(ACTIVITY_VERBS['thread.finished'].safeParse({ title: 'x'.repeat(200), messages: 3 }).success).toBe(true)
    expect(ACTIVITY_VERBS['thread.finished'].safeParse({ content: 'hello' }).success).toBe(false)
    expect(ACTIVITY_VERBS['member.joined'].safeParse({ role: 'owner' }).success).toBe(false)
    expect(isActivityVerb('thread.deleted')).toBe(false)
    expect(isActivityVerb('toString')).toBe(false)
  })

  test('cutTitle keeps at most 200 characters and never splits a surrogate pair', () => {
    expect(cutTitle('short')).toBe('short')
    expect(cutTitle('x'.repeat(250))).toHaveLength(200)
    const emoji = `${'x'.repeat(199)}😀tail`
    const cut = cutTitle(emoji)
    expect(cut).toBe('x'.repeat(199))
    expect(cutTitle(`${'x'.repeat(198)}😀tail`)).toBe(`${'x'.repeat(198)}😀`)
  })
})

describe('visibility rules', () => {
  test('a type is registered once, with a valid name; the returned function removes it', () => {
    const remove = registerActivityVisibility('unit_thing', (sql, userId) => sql`exists (select 1 where ${userId} = 'x')`)
    expect(activityVisibilityTypes()).toContain('unit_thing')
    expect(() => registerActivityVisibility('unit_thing', (sql) => sql`true`)).toThrow('already registered')
    for (const bad of ['Workspace', 'a-b', '', 'x'.repeat(65), "a'; drop"]) expect(() => registerActivityVisibility(bad, (sql) => sql`true`)).toThrow(TypeError)
    remove()
    expect(activityVisibilityTypes()).not.toContain('unit_thing')
  })

  test('without a viewer, or without rules, resource rows are visible to nobody', () => {
    expect((resourceVisibility(recordingTag, null) as unknown as Recorded).text).toBe('false')
    const types = activityVisibilityTypes()
    if (types.length === 0) expect((resourceVisibility(recordingTag, 'u1') as unknown as Recorded).text).toBe('false')
  })

  test("the condition is one branch per type, each with the type and the viewer's id as values", () => {
    const removeA = registerActivityVisibility('unit_a', (sql, userId) => sql`exists (select 1 from a_access x where x.id = a.object_id and x.user_id = ${userId})`)
    const removeB = registerActivityVisibility('unit_b', (sql, userId) => sql`exists (select 1 from b_access x where x.user_id = ${userId})`)
    try {
      const hostile = "u1' or 1=1 --"
      const c = resourceVisibility(recordingTag, hostile) as unknown as Recorded
      expect(c.text).toContain('(a.object_type = $ and ([exists (select 1 from a_access x where x.id = a.object_id and x.user_id = $)]))')
      expect(c.text).toContain('(a.object_type = $ and ([exists (select 1 from b_access x where x.user_id = $)]))')
      expect(c.text).not.toContain(hostile)
      expect(c.values).toEqual(expect.arrayContaining(['unit_a', 'unit_b', hostile]))
    } finally {
      removeA()
      removeB()
    }
  })
})
