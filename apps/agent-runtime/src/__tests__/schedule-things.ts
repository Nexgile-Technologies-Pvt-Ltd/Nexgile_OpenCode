/** The package `nights` with a schedule, active in the area `finance`, for the tests of schedules (FLW-1, #2062). */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'

export const SCHEDULES = '/api/v1/areas/finance/schedules'
/** Every night at half past two. Its setting is `schedules.nights_returns_nightly`. */
export const NIGHTLY = 'nights.returns.nightly'

export const nightly = ({ cron = '30 2 * * *', key = '${run.id}' } = {}): Record<string, string> =>
  workflow({ triggers: `- { id: by-hand, kind: manual }\n  - { id: nightly, kind: schedule, title: Every night, cron: "${cron}", case_key: "${key}", input: { order: "\${run.startedAt}" } }` })

const active = new WeakMap<Program, Promise<string>>()
/** Installs and activates it once for each program. */
export function nightsIn(program: Program): Promise<string> {
  let made = active.get(program)
  if (!made) active.set(program, (made = activate(program, nightly(), 'finance', 'nights')))
  return made
}
