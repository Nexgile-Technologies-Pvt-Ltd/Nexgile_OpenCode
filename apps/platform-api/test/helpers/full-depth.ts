import { changeFlag } from '../../src/flags/store.ts'
import { FULL_DEPTH_FLAG } from '../../src/specs/full-depth.ts'
import type { OrgsWorld } from './two-orgs.ts'

/** Turns `specs.full_depth` on or off for these organisations of a test, as an operator does, whatever it is for everybody else. */
export async function setFullDepth(w: Pick<OrgsWorld, 't' | 'deps'>, on: boolean, ...orgIds: string[]): Promise<void> {
  const rules = { enabled: true, allowOrgs: on ? orgIds : [], denyOrgs: on ? [] : orgIds }
  await changeFlag(w.t.db, FULL_DEPTH_FLAG, () => rules, { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `test: ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}
