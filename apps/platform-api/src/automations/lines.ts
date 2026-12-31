/**
 * LRN-1: the six lines **From idea to live code** of a project's Automations page (docs/specs/automations.md; which automation does
 * which line is in `@nexgile/spec-model/automations/lines`): how each stands, and the switch.
 *
 * - The automations of a line are those added from its Recommended automation and those a team made itself that do the same, so
 *   no second one is made beside them. The line is on while one of them is on and not paused.
 * - A line names the first thing it needs and does not have: a switch of the platform, a connected repository, one whose host tells of
 *   pushes, a cloud workspace of the caller with a repository of the project (**Build it**), an AI connection the project's agent
 *   reaches. An AI connection that fails for now is not missing: it may work in a minute.
 * - **On** (`automations.manage`, one transaction under the project's lock, so a second press finds it done): an automation of the line
 *   that is off or paused is switched on, the one of the Recommended automation first; only without any is it added. **Compare code
 *   and documents** does so for each repository of the project, and adds it for one that was connected since; its first check starts
 *   when it has documents to read and never made one. The person whose automation was paused because they lost access is
 *   replaced by the caller. What is added has the name of its line (with `specs.full_depth`: the home, the runs and the letters then
 *   call it as the switch does) and starts with a limit for the month: the one asked for, else the line's.
 * - **Off**: every automation of the line that is on. Their runs stay, and what runs now goes on to its end.
 */
import type { OrgTx } from '@nexgile/db'
import { AutomationRestrictions, type AutomationLine, type AutomationLineNeed, type SwitchLineAnswer } from '@nexgile/platform-client'
import { doesTheSame, IDEA_TO_CODE_LINES, LINES, repositoriesOf, type IdeaToCodeLine } from '@nexgile/spec-model/automations/lines'
import { entryNeedsRepository, entryOf, RECOMMENDED_AUTOMATIONS, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import type { z } from 'zod'
import { projectRepositories, runnableWorkspaces } from '../handoff/workspaces.ts'
import { ApiError } from '../http/errors.ts'
import type { HostedModelGate } from '../modules/ai-settings/hosted-model.ts'
import { agentReadiness } from '../specs/agent-jobs/readiness.ts'
import { FULL_DEPTH_FLAG } from '../specs/full-depth.ts'
import { projectRoleOf, roleMayUseRiskySettings } from './authz.ts'
import { connectedRepositories, hostsWithPushes, RUN_AS_PAUSES, withFirstCheck, type ConnectedRepository } from './code-drift-offer.ts'
import type { RecommendedCatalogue } from './recommended-catalogue.ts'
import { addRecommended, firstRunOf, listedTrigger, offeredOf, startFirstRun } from './recommended.ts'
import { setEnabled, updateAutomation, type AutomationsEnv } from './service.ts'
import { countForCreate, listAutomations, readOrgPause, type AutomationRow, type RunRow } from './store.ts'

export interface LinesEnv extends AutomationsEnv {
  /** ACC-5: the platform's own model, which stands in for a missing AI connection where it is offered. */
  hostedModel: HostedModelGate | null
}

const isOn = (a: Pick<AutomationRow, 'enabled' | 'pausedReason'>): boolean => a.enabled && a.pausedReason === null

/** The project's automations that do a line, those that are on first, then those of the Recommended automation, then the oldest. Pure. */
export function automationsOf(line: IdeaToCodeLine, rows: readonly AutomationRow[]): AutomationRow[] {
  const rank = (a: AutomationRow) => (isOn(a) ? 0 : 2) + (a.recommendedId === LINES[line].entryId ? 0 : 1)
  return rows.filter((a) => doesTheSame(line, a)).sort((a, b) => rank(a) - rank(b))
}

/** What the lines need of the project, read once for all of them. */
interface Ground {
  /** Every connected repository, and whether its pushes start automations. */
  connected: ConnectedRepository[]
  workspace: boolean
  ai: boolean
}

async function groundOf(tx: OrgTx, env: LinesEnv, callerId: string, projectId: string): Promise<Ground> {
  const connected = await connectedRepositories(tx, projectId, hostsWithPushes((flag) => env.flagEnabled?.(flag, tx.orgId) !== false))
  const build = await projectRepositories(tx, projectId)
  const readiness = await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted: env.hostedModel })
  return {
    connected,
    workspace: (await runnableWorkspaces(tx, callerId, build.map((r) => r.id))).length > 0,
    ai: readiness.ready || readiness.reason === 'connection_failing',
  }
}

/** The first thing a line needs that is not there (null: it can be switched on). Pure. */
export function missingOf(line: IdeaToCodeLine, ground: Ground): AutomationLineNeed | null {
  const there: Record<AutomationLineNeed, boolean> = {
    repository: ground.connected.length > 0,
    pushes: ground.connected.some((r) => r.pushes),
    workspace: ground.workspace,
    ai: ground.ai,
  }
  return LINES[line].needs.find((need) => !there[need]) ?? null
}

/** Whether automations may start at all: the operator's switch and the platform's `specs.automations`. */
const automationsOn = (env: LinesEnv, orgId: string): boolean => !env.limits.disabled && env.featureEnabled(orgId)

/** The entry of a line as the platform offers it to the organisation (null: switched off there). */
function offeredEntry(line: IdeaToCodeLine, env: LinesEnv, catalogue: RecommendedCatalogue, orgId: string): RecommendedAutomationEntry | null {
  if (!automationsOn(env, orgId)) return null
  if (line === 'build' && env.flagEnabled?.('specs.run_in_cloud', orgId) === false) return null
  return entryOf(offeredOf(catalogue, env, orgId), LINES[line].entryId)
}

/** How the six lines stand for a person of the project, in their order. A line the app does not ship is told as switched off. */
export async function automationLines(tx: OrgTx, env: LinesEnv, catalogue: RecommendedCatalogue, callerId: string, projectId: string, rows: readonly AutomationRow[]): Promise<Array<z.input<typeof AutomationLine>>> {
  const ground = await groundOf(tx, env, callerId, projectId)
  const out: Array<z.input<typeof AutomationLine>> = []
  for (const line of IDEA_TO_CODE_LINES) {
    const offered = offeredEntry(line, env, catalogue, tx.orgId)
    const entry = offered ?? (entryOf(RECOMMENDED_AUTOMATIONS, LINES[line].entryId) as RecommendedAutomationEntry)
    const mine = automationsOf(line, rows)
    const restrictions = AutomationRestrictions.parse(entry.restrictions ?? {})
    const pushing = ground.connected.filter((r) => r.pushes)
    const first = offered && line === 'compare' && !mine.some(isOn) ? await firstRunOf(tx, entry, projectId) : null
    const checked = first?.repositories.filter((r) => r.documents > 0 && pushing.some((p) => p.repositoryId === r.repositoryId)) ?? []
    out.push({
      id: line,
      entryId: entry.id,
      on: mine.some(isOn),
      automationIds: mine.slice(0, 100).map((a) => a.id),
      trigger: listedTrigger(entry),
      missing: offered ? missingOf(line, ground) : 'switched_off',
      adminsOnly: entry.adminsOnly === true,
      plan: {
        maxCostUsdPerRun: restrictions.maxCostUsdPerRun,
        maxRunsPerDay: restrictions.maxRunsPerDay,
        monthUsd: LINES[line].monthUsd,
        firstCheck: checked.length === 0 ? null : { documents: checked.reduce((n, r) => n + r.documents, 0), estimatedCostUsd: Math.round(checked.reduce((n, r) => n + r.estimatedCostUsd, 0) * 100) / 100 },
      },
      repositories: entryNeedsRepository(entry) ? { all: pushing.length, covered: pushing.filter((p) => mine.some((a) => isOn(a) && repositoriesOf(a).includes(p.repositoryId))).length } : null,
    })
  }
  return out
}

/** SWI-1: how some of the lines stand, for what is offered: whether one could run now, is on, is there, and was ever switched. */
export async function lineStands<L extends IdeaToCodeLine>(tx: OrgTx, env: LinesEnv, catalogue: RecommendedCatalogue, callerId: string, projectId: string, lines: readonly L[], rows: readonly AutomationRow[]): Promise<Record<L, { canRun: boolean; isOn: boolean; isThere: boolean; wasSwitched: boolean }>> {
  const ground = await groundOf(tx, env, callerId, projectId)
  return Object.fromEntries(
    lines.map((line) => {
      const mine = automationsOf(line, rows)
      return [line, { canRun: offeredEntry(line, env, catalogue, tx.orgId) !== null && missingOf(line, ground) === null, isOn: mine.some(isOn), isThere: mine.length > 0, wasSwitched: mine.some((a) => a.enabled || a.switchedAt !== null) }]
    }),
  ) as Record<L, { canRun: boolean; isOn: boolean; isThere: boolean; wasSwitched: boolean }>
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

const NEEDS: Readonly<Record<AutomationLineNeed, string>> = {
  repository: 'This project has no connected repository. Connect one first.',
  pushes: "Nexgile hears of no pushes to this project's repositories, so nothing would start this.",
  workspace: "You have no cloud workspace with one of this project's repositories, so it would have no place to work in.",
  ai: "The project's agent has no AI connection it can use.",
}

/** The switch of a line (see the file comment). */
export async function switchLine(
  tx: OrgTx,
  env: LinesEnv,
  catalogue: RecommendedCatalogue,
  callerId: string,
  projectId: string,
  line: IdeaToCodeLine,
  body: { on: boolean; maxCostUsdPerMonth?: number | undefined },
): Promise<{ on: boolean; changed: z.input<typeof SwitchLineAnswer>['changed']; firstRuns: RunRow[] }> {
  if (!body.on && body.maxCostUsdPerMonth !== undefined) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.maxCostUsdPerMonth', message: 'is only for switching on' }] })
  }
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  const mine = automationsOf(line, await listAutomations(tx, projectId, Math.max(env.limits.projectMax, 1000)))
  const changed: z.input<typeof SwitchLineAnswer>['changed'] = []
  if (!body.on) {
    for (const a of mine) {
      if (!a.enabled) continue
      await setEnabled(tx, env, callerId, a.id, false)
      changed.push({ automationId: a.id, name: a.name, change: 'switched_off' })
    }
    return { on: false, changed, firstRuns: [] }
  }

  const entry = offeredEntry(line, env, catalogue, tx.orgId)
  if (!entry) {
    const flag = automationsOn(env, tx.orgId) ? (entryOf(RECOMMENDED_AUTOMATIONS, LINES[line].entryId)?.flag ?? 'specs.run_in_cloud') : 'specs.automations'
    throw new ApiError('feature_disabled', 'This is turned off on this platform for now.', { details: { flag } })
  }
  if (entry.adminsOnly && !roleMayUseRiskySettings(await projectRoleOf(tx, callerId, projectId))) {
    throw new ApiError('forbidden', 'Only an Owner or an Admin of the project may switch this on: it opens pull requests by itself.', { details: { reason: 'risky_setting', settings: ['cloudTaskPermissionMode', 'mayOpenPullRequests'] } })
  }
  const ground = await groundOf(tx, env, callerId, projectId)
  const missing = missingOf(line, ground)
  if (missing) throw conflict(`needs_${missing}`, NEEDS[missing])
  if (await readOrgPause(tx)) throw conflict('org_paused', "The organisation's automations are paused, so this would not run. Resume them first.")

  const month = body.maxCostUsdPerMonth
  /** 400 for a month that holds less than one run. */
  const atLeastARun = (perRunUsd: number): void => {
    if (month === undefined || month >= perRunUsd) return
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.maxCostUsdPerMonth', message: `must be at least ${perRunUsd} (the cost limit of one run)` }] })
  }
  const firstRuns: RunRow[] = []
  /** Switches an automation on that is there, with the limit that was asked for. */
  const switchOn = async (a: AutomationRow): Promise<AutomationRow> => {
    atLeastARun(a.restrictions.maxCostUsdPerRun)
    if (RUN_AS_PAUSES.includes(a.pausedReason)) await updateAutomation(tx, env, callerId, a.id, { runAsUserId: callerId })
    if (month !== undefined && month !== a.restrictions.maxCostUsdPerMonth) await updateAutomation(tx, env, callerId, a.id, { restrictions: { ...a.restrictions, maxCostUsdPerMonth: month } })
    changed.push({ automationId: a.id, name: a.name, change: 'switched_on' })
    return setEnabled(tx, env, callerId, a.id, true)
  }
  const make = async (repositoryId?: string): Promise<AutomationRow> => {
    atLeastARun(AutomationRestrictions.parse(entry.restrictions ?? {}).maxCostUsdPerRun)
    const added = await addRecommended(tx, env, catalogue, callerId, projectId, entry.id, {
      ...(repositoryId ? { repositoryId, firstRun: entry.firstRun !== undefined } : {}),
      maxCostUsdPerMonth: month ?? LINES[line].monthUsd,
      ...(env.flagEnabled?.(FULL_DEPTH_FLAG, tx.orgId) === true ? { name: LINES[line].name } : {}),
    })
    if (added.firstRun) firstRuns.push(added.firstRun)
    changed.push({ automationId: added.row.id, name: added.row.name, change: 'made' })
    return setEnabled(tx, env, callerId, added.row.id, true)
  }

  if (!entryNeedsRepository(entry)) {
    const first = mine[0]
    if (!first) await make()
    else if (!isOn(first)) await switchOn(first)
    return { on: true, changed, firstRuns }
  }
  const checked = await withFirstCheck(tx, mine.map((a) => a.id))
  const plan = await firstRunOf(tx, entry, projectId)
  for (const { repositoryId } of ground.connected.filter((r) => r.pushes)) {
    const first = mine.find((a) => repositoriesOf(a).includes(repositoryId))
    if (!first) await make(repositoryId)
    else if (!isOn(first) && !changed.some((c) => c.automationId === first.id)) {
      const row = await switchOn(first)
      const documents = plan?.repositories.find((r) => r.repositoryId === repositoryId)?.documents ?? 0
      if (documents > 0 && !checked.has(first.id)) firstRuns.push(await startFirstRun(tx, env, callerId, row, { repositoryId, documents }))
    }
  }
  return { on: true, changed, firstRuns }
}
