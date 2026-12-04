/**
 * SAG-04 step 4's loop guard without a database: an automation never runs for an event it made itself, and no run
 * starts at a chain depth of 3, the desktop's `MAX_AUTOMATION_CHAIN_DEPTH`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUTOMATION_LIMITS } from '@nexgile/platform-client'
import { loopGuardTrips } from '../rules.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541c99'
const OTHER = '01a2273d-97a2-7000-9e62-918f72541c98'

describe('loopGuardTrips', () => {
  test('an event the automation made itself trips the guard at any depth', () => {
    for (const chainDepth of [0, 1, 2]) expect(loopGuardTrips(ID, { sourceRef: `automation:${ID}`, chainDepth })).toBe(true)
  })

  test("another automation's event runs below depth 3 and trips the guard from depth 3", () => {
    expect([0, 1, 2, 3, 4, 100].map((chainDepth) => loopGuardTrips(ID, { sourceRef: `automation:${OTHER}`, chainDepth }))).toEqual([false, false, false, true, true, true])
  })

  test("a person's event, a schedule and a push (no source) run", () => {
    expect(loopGuardTrips(ID, { sourceRef: null, chainDepth: 0 })).toBe(false)
    expect(loopGuardTrips(ID, { chainDepth: 0 })).toBe(false)
  })

  test('a source that only resembles the automation does not trip it', () => {
    expect(loopGuardTrips(ID, { sourceRef: `automation:${ID.toUpperCase()}`, chainDepth: 0 })).toBe(false)
    expect(loopGuardTrips(ID, { sourceRef: `automation:${ID}:x`, chainDepth: 0 })).toBe(false)
    expect(loopGuardTrips(ID, { sourceRef: ID, chainDepth: 0 })).toBe(false)
  })

  test("the depth is the desktop's MAX_AUTOMATION_CHAIN_DEPTH", () => {
    const desktop = readFileSync(join(import.meta.dir, '../../../../../packages/server-core/src/sessions/session-manager/constants.ts'), 'utf8')
    const depth = /export const MAX_AUTOMATION_CHAIN_DEPTH = (\d+)/.exec(desktop)?.[1]
    expect(Number(depth)).toBe(AUTOMATION_LIMITS.maxChainDepth)
    expect(AUTOMATION_LIMITS.maxChainDepth).toBe(3)
  })
})
