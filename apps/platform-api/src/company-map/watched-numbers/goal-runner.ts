/**
 * USE-6 (#2470), on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client` internal/data-numbers.ts):
 *
 * POST /internal/v1/runner/data/map-numbers  runner.dataMapNumbers  1,200 an hour per runner instance
 * POST /internal/v1/runner/data/number       runner.dataNumber        600 an hour per runner instance
 *
 * A number of the company map that measures the goal of a workstream. It is asked with the rights that whoever set the goal has at that moment, as a watched number is (clock.ts). Everybody in the
 * workspace reads the goal, and so does the channel in which its workstream lives, so there is no value where one of them may not ask for it.
 */
import type { OrgTx } from '@nexgile/db'
import { DATA_LINES_TYPE, RUNNER_NUMBER_LIMITS, type RunnerDataMapNumbers, type RunnerDataNumberLine } from '@nexgile/platform-client/internal'
import type { ROUTES } from '@nexgile/platform-client'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import { inLines, isIn } from '../../data-connections/runner-routes.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { workspacePeople } from '../../modules/runners/access.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { giveNumber, listNumbers, NoValue } from '../numbers/give.ts'
import { isWatching, ownRowsIn, whyOf } from './clock.ts'
import { goalMeasured, goalStands } from './goals.ts'
import { type Hearing, hearingOf, hearingsOf } from './hearing.ts'
import * as store from './store.ts'

type Routes = typeof ROUTES
const ASK_MS = 200_000
const NO_NUMBERS: RunnerDataMapNumbers = { numbers: [], isMore: false }
const NOT_YOURS = 'The number is not there, does not count now, or whoever set the goal may not ask for it. Choose another number, or let somebody set the goal who may ask for it.'
const IN_A_CHANNEL = 'This workstream lives in a channel, where everybody would read the value. A number of the company map is only for people who may ask for it.'
const CHANGED = 'The number was changed in the company map while it was asked.'

/** Somebody who would read the value and may not ask for it: a sentence. Null: everybody may. */
async function whoMayNot(env: DataEnv, tx: OrgTx, { workspaceId, projectId, numberId }: { workspaceId: string; projectId: string; numberId: string }, others: readonly string[]): Promise<string | null> {
  const [home] = await tx.named('company_map.goal_in_channel')<{ id: string }>`select id from cowork_chat_homes where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and project_id = ${projectId} limit 1`
  if (home) return IN_A_CHANNEL
  const hearings = hearingsOf(env, tx, [numberId])
  for (const id of others) {
    if ((await hearings(id))(numberId)) continue
    const [person] = await tx.named('company_map.goal_reader')<{ name: string }>`select left(coalesce(nullif(display_name, ''), primary_email::text), 200) as name from users where id = ${id}`
    return `${person?.name ?? 'Somebody'} can read this workstream and may not ask for the number. Its value is only there when everybody in the workspace may ask for it.`
  }
  return null
}

export function goalRunnerHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in 'runner.dataMapNumbers' | 'runner.dataNumber']: HandlerDef<Routes[Id]> } {
  return {
    'runner.dataMapNumbers': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: a person reads which numbers of the company map they may ask for' },
      async handle(ctx, { body: { personId, words } }): Promise<RunnerDataMapNumbers> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!isWatching(env, orgId)) return NO_NUMBERS
        return deps.db.withOrg(orgId, async (tx) => {
          if (!(await isIn(tx, workspaceId, personId))) return NO_NUMBERS
          const { numbers, next } = await listNumbers(env, tx, { orgId, userId: personId, token: null }, { search: words, limit: RUNNER_NUMBER_LIMITS.found })
            .catch((error: unknown) => { if (error instanceof ApiError && error.code === 'forbidden') return { numbers: [], next: null }; throw error })
          return { numbers: numbers.map(({ id, title, unit, noDays }) => ({ id, title: title.slice(0, 300), unit, noDays })), isMore: next !== null }
        }, { name: 'company_map.goal_numbers' })
      },
    },
    'runner.dataNumber': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'each question to a source is written there with what became of it, in the name of whoever set the goal (data.asked, data.asked_across)' },
      async handle(ctx, { body: { personId, projectId, number: numberId, days, timeZone, goal } }) {
        const { orgId, homeWorkspaceId: workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const at = new Date(env.now())
        const over = store.daysOf({ days, hourly: false, timeZone }, at)
        const where = { workspaceId, personId, at }
        const isMain = goal?.now?.numbers.some((one) => one.isMain && one.id === numberId) ?? false
        /** What came of it stands on the page of the number. */
        const ends = async (line: Exclude<RunnerDataNumberLine, { line: 'wait' }>, meaning?: string): Promise<RunnerDataNumberLine> => {
          const measured = line.line === 'no' ? { no: line.message ?? '' } : { value: line.value, from: over?.from ?? null, to: over?.to ?? null, meaning: meaning! }
          if (goal && isMain) await deps.db.withOrg(orgId, (tx) => goalMeasured(tx, where, goal, measured), { name: 'company_map.goal_measured' })
          ctx.log.info('A goal was measured with a number of the company map', { event: 'company_map.goal_measured', org_id: orgId, workspace_id: workspaceId, runner_instance_id: runnerInstanceId, state: line.line === 'no' ? line.why : 'answer', is_try: goal === null })
          return line
        }
        const run = async (signal: AbortSignal): Promise<RunnerDataNumberLine> => {
          if (!isWatching(env, orgId)) return { line: 'no', why: 'off' }
          const begun = await deps.db.withOrg(orgId, async (tx): Promise<{ meaning: string; isForOthers: boolean } | { no: string }> => {
            if (goal) await goalStands(tx, where, goal)
            const hearing: Hearing | null = (await isIn(tx, workspaceId, personId)) ? await hearingOf(env, tx, personId, numberId) : null
            const meaning = hearing && (await store.meaningOf(tx, numberId))
            if (!hearing || meaning === null) return { no: NOT_YOURS }
            const others = (await workspacePeople(tx, workspaceId)).filter((id) => id !== personId)
            const no = (await whoMayNot(env, tx, { workspaceId, projectId, numberId }, others)) ?? (others.length > 0 ? await ownRowsIn(env, tx, hearing) : null)
            return no === null ? { meaning: meaning!, isForOthers: others.length > 0 } : { no }
          }, { name: 'company_map.goal_asks' })
          if ('no' in begun) return ends({ line: 'no', why: 'closed', message: begun.no })
          try {
            const { given } = await giveNumber(env, { orgId, userId: personId, token: null, isForOthers: begun.isForOthers, isProgram: goal !== null }, numberId, { ...(over && { from: over.from, to: over.to }), by: [] }, signal, async () => {}, ASK_MS)
            const meaning = await deps.db.withOrg(orgId, (tx) => store.meaningOf(tx, numberId), { name: 'company_map.goal_meaning' })
            if (meaning !== begun.meaning) return await ends({ line: 'no', why: 'away', message: CHANGED })
            if (given.value === null) return await ends({ line: 'no', why: 'none', message: over ? `There is no value from ${over.from} to ${over.to}: nothing counts in these days.` : 'There is no value: nothing counts yet.' })
            return await ends({ line: 'answer', value: given.value, meaning }, meaning)
          } catch (error) {
            if (signal.aborted || !(error instanceof ApiError) || error.code === 'internal') throw error
            if (!(error instanceof NoValue)) return ends({ line: 'no', why: 'closed', message: error.code === 'forbidden' ? NOT_YOURS : whyOf(error) })
            const isAway = error.reason === 'away' || error.reason === 'limit' || error.reason === 'changed'
            return ends({ line: 'no', why: isAway ? 'away' : 'closed', message: error.message.slice(0, 2_000) })
          }
        }
        return { contentType: DATA_LINES_TYPE, body: inLines(run, { signal: ctx.signal, log: ctx.log }) }
      },
    },
  }
}
