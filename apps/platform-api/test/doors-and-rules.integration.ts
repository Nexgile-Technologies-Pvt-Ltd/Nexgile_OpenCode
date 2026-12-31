/**
 * The table of doors and rules on the platform alone (LST-3, #2403; docs/security/doors-and-rules.md): through each door that needs no workspace, one person tries to
 * begin work while a rule is loose, tight and loose again, with rules that an administrator set on the pages and with the API for settings. The fields that need a
 * real workspace are in `apps/web/e2e/walks/strict-company.e2e.ts`. Run by `bun run test:platform doors-and-rules`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Ground, RULES_SET, WAYS } from '../../../infra/tests/doors-and-rules/rules.ts'
import { DOORS, type DoorId, FIELDS, RULE_IDS, RULES } from '../../../infra/tests/doors-and-rules/table.ts'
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

  // whoever left comes back without anything, so that rule is the last
  const tried = RULE_IDS.filter((rule) => RULES_SET[rule] && 'says' in FIELDS[rule][id] && FIELDS[rule][id].at !== 'stack').sort((a, b) => Number(a === 'left') - Number(b === 'left'))
  for (const way of WAYS) {
    if (way !== WAYS[0]) test(`later, ${way}`, async () => void (await door.later?.()))
    test.each(tried)(`%s, set ${way === 'pages' ? 'on the pages' : 'with the API for settings'}`, async (rule) => {
      const { tighten, loosen } = RULES_SET[rule]!
      const field = FIELDS[rule][id]
      const says = 'says' in field ? field.says : ''
      const knock = async (change: typeof tighten) => {
        await change(on, way)
        await hears(door)
        return door.knock()
      }
      const [before, refused, after] = [await knock(loosen), await knock(tighten), await knock(loosen)]
      const what = `${RULES[rule].title}, ${DOORS[id].title}`
      if (process.env.SHOW_KNOCKS) console.log('KNOCK', id, rule, way, JSON.stringify([before.through, refused.through, after.through, refused.says, before.through ? '' : before.says, after.through ? '' : after.says]))
      expect([what, before.through, refused.through, after.through]).toEqual([what, true, false, true])
      expect(refused.says).toContain(says)
    })
  }
})
