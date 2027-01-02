/**
 * The table of doors and rules on the platform alone (LST-3, #2403; docs/security/doors-and-rules.md): through each door that needs no workspace, one person tries to
 * begin work while a rule is loose, tight and loose again, with rules that an administrator set on the pages and with the API for settings. The fields that need a
 * real workspace are in `apps/web/e2e/walks/strict-company.e2e.ts`. Run by `bun run test:platform doors-and-rules`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Ground, RULES_SET, WAYS } from '../../../infra/tests/doors-and-rules/rules.ts'
import { type Door, DOORS, type DoorId, FIELDS, RULE_IDS, RULES } from '../../../infra/tests/doors-and-rules/table.ts'
import { ground, hears, type OpenDoor, PLATFORM_DOORS } from './doors-and-rules/doors.ts'

setDefaultTimeout(120_000)

describe.each(Object.entries(PLATFORM_DOORS) as Array<[DoorId, () => Promise<OpenDoor>]>)('%s', (id, open) => {
  let door: OpenDoor
  let on: Ground
  beforeAll(async () => {
    door = await open()
    on = await ground(door)
  }, 120_000)
  afterAll(async () => void (await door?.close()))

  const { names }: Door = DOORS[id]
  /** What the record that administrators read says of refusals, `<action> <reason>`, with the person or their token where it names one. */
  const recorded = async (): Promise<Array<{ id: string; row: string; by: string | null }>> => {
    const rows: Array<{ id: string; action: string; outcome: string; by: string | null; details: { reason?: string; code?: string; asked?: string; door?: string } }> = await door.w.t.admin`
      select e.id, e.action, e.outcome, coalesce(t.user_id::text, e.actor_id) as by, e.details from audit_events e left join api_tokens t on e.actor_type = 'api_token' and t.id::text = e.actor_id
      where e.org_id = ${door.orgId} and e.outcome <> 'success' order by e.occurred_at, e.id`
    for (const { action, details } of rows) if (action === 'cowork_thread.refused') expect([names, details.asked]).toEqual([[details.door ?? 'none'], 'start'])
    return rows.map(({ id, action, by, details }) => ({ id, row: `${action} ${details.reason ?? details.code}`, by }))
  }

  // no rule that an administrator sets, and no way around it either: an operator suspended the organisation, or its own key does not open its data any more (CTL-9)
  test.each(['its own key is refused', 'it is suspended'])('nothing begins in an organisation that is halted: %s', async (why) => {
    const halted = async (is: boolean) => {
      const at = is ? new Date(door.w.clock.now) : null
      await (why === 'it is suspended'
        ? door.w.t.admin`update organizations set suspended_at = ${at}, suspended_reason = ${is ? 'test' : null}, suspended_by = ${is ? 'test' : null} where id = ${door.orgId}`
        : door.w.t.admin`update organizations set key_locked_at = ${at} where id = ${door.orgId}`)
      await hears(door)
    }
    const threads = async () => (await door.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${door.orgId}`)[0]!.n as number
    const before = await door.knock()
    const begun = await threads()
    await halted(true)
    const refused = await door.knock().catch((err: unknown) => ({ through: false, says: `threw ${err instanceof Error ? err.message : String(err)}` }))
    const meanwhile = await threads()
    await halted(false)
    const after = await door.knock()
    expect([id, before.through, refused.through, after.through]).toEqual([id, true, false, true])
    // an alarm takes the threads of the one before away first
    expect(meanwhile).toBeLessThanOrEqual(begun)
  })

  // whoever left comes back without anything, so that rule is the last
  const tried = RULE_IDS.filter((rule) => RULES_SET[rule] && 'says' in FIELDS[rule][id] && FIELDS[rule][id].at !== 'stack').sort((a, b) => Number(a === 'left') - Number(b === 'left'))
  for (const way of WAYS) {
    if (way !== WAYS[0]) test(`later, ${way}`, async () => void (await door.later?.()))
    test.each(tried)(`%s, set ${way === 'pages' ? 'on the pages' : 'with the API for settings'}`, async (rule) => {
      const { tighten, loosen } = RULES_SET[rule]!
      const field = FIELDS[rule][id]
      if (!('says' in field)) throw new Error('no such field')
      const knock = async (change: typeof tighten) => {
        await change(on, way)
        await hears(door)
        return door.knock()
      }
      const before = await knock(loosen)
      const known = new Set((await recorded()).map((one) => one.id))
      const refused = await knock(tighten)
      const rows = await recorded()
      const after = await knock(loosen)
      const what = `${RULES[rule].title}, ${DOORS[id].title}`
      if (process.env.SHOW_KNOCKS) console.log('KNOCK', id, rule, way, JSON.stringify([before.through, refused.through, after.through, refused.says, rows.filter((one) => !known.has(one.id)).map((one) => one.row), before.through ? '' : before.says, after.through ? '' : after.says]))
      expect([what, before.through, refused.through, after.through]).toEqual([what, true, false, true])
      expect(refused.says).toContain(field.says)
      // administrators read who was refused, and why; refusals from one address are written once in a while and not each time (docs/cloud/allowed-addresses.md)
      const now = rows.filter((one) => !known.has(one.id) || (rule === 'address' && way !== WAYS[0]))
      if ('nobody' in field.record) expect([what, now.map((one) => one.row)]).toEqual([what, []])
      else {
        const { row } = field.record
        const mine = now.filter((one) => one.row === row)
        expect([what, now.map((one) => one.row)]).toEqual([what, expect.arrayContaining([row])])
        const isKnown = !row.endsWith(' not_known')
        expect(mine.every(({ by }) => (by === door.who.userId) === isKnown)).toBe(true)
      }
    })
  }
})
