/** The two made-up lists with the whole way to their match: the store of the map, its rights and its routes as the service has them (ONE-3). */
import { expect } from 'bun:test'
import { CompanyMapDecided } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { companyMapHandlers } from '../../routes.ts'
import { ITSELF, takeInCowork } from '../../sources/changes.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../sources/env.ts'
import { matchEnv } from '../env.ts'
import { matchHandlers } from '../handlers.ts'
import type { MatchEnv } from '../work.ts'
import { listsWorld } from './lists-world.ts'

/** What a program of the map keeps to itself is not sent by a person. */
export const said = ({ state: _state, ...content }: Record<string, unknown>) => content

export async function matchWorld(of: Parameters<typeof listsWorld>[0]) {
  let deps!: AppDeps
  let env!: MatchEnv
  const w = await listsWorld(of, (given, data) => {
    deps = given
    env = { ...matchEnv(given), ...data }
    return { ...companyMapHandlers(given), ...matchHandlers(given, env) }
  })
  const flag = async (isOn: boolean): Promise<void> => {
    await w.x.w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${COMPANY_MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    // a read that is under way began before this change, and the first call only waits for it
    await w.x.w.deps.flags.refresh()
    await w.x.w.deps.flags.refresh()
  }
  const call = (who: Person, method: string, rest: string, body?: unknown) => w.x.api.call(who, method, `/api/v1/orgs/${w.x.A}/company-map${rest}`, body)
  const ok = async (answer: ReturnType<typeof call>, status = 200): Promise<unknown> => {
    const { status: got, text, body } = await answer
    expect([got, text.slice(0, 500)]).toEqual([status, expect.any(String)])
    return body
  }
  const write = async (kind: string, content: Record<string, unknown>) => CompanyMapDecided.parse(await ok(call(w.x.P.editor, 'POST', '/entries', { kind, content: said(content) }), 201)).entry
  const approve = async (key: string): Promise<CompanyMapDecided['entry']> => {
    const now = (await ok(call(w.x.P.admin, 'GET', `/entries/${key}`))) as { digest: string; revision: number }
    return CompanyMapDecided.parse(await ok(call(w.x.P.admin, 'POST', `/entries/${key}`, { decision: 'approve', seen: now.digest, revision: now.revision }))).entry
  }
  await flag(true)
  await w.x.w.t.db.withOrg(w.x.A, (tx) => takeInCowork(sourcesEnv(deps), tx, ITSELF), { name: 'test' })
  return { ...w, env, flag, call, ok, write, approve }
}
export type MatchWorld = Awaited<ReturnType<typeof matchWorld>>
