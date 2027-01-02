/**
 * On which days another model began to answer for an agent, or for the judges that look at its work. Nobody released anything then, and the scores can
 * change all the same: a maker has put another model behind the same name (docs/agents/quality.md#when-the-model-changes-by-itself).
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { dayOf } from '../ledger/window.ts'
import { everyModel } from '../models/tests.ts'
import { changesOfVersions } from '../models/versions.ts'
import type { ModelChoice } from '../models/settings.ts'
import type { ModelVersionRow } from '../store/index.ts'
import { howOfJudge } from './judge-work.ts'
import type { JudgeOfSetting } from './setting.ts'

export interface ModelChange {
  at: Date
  /** By the clock of the area. */
  day: string
  /** The name in the settings, which is the same as before. */
  model: string
  /** What its maker calls the one that answers since then, and the one before. */
  version: string
  before: string
  /** It judges the work, and the agent works as it did. */
  judges: boolean
}

/** The roles of the models that answer for an agent, and of those that judge it. */
export function rolesAround(pkg: Pick<AgentPackage, 'agents' | 'judges'>, agent: string, judges: readonly JudgeOfSetting[]): { works: string | null; judge: string[] } {
  const judge = judges.flatMap((one) => {
    const how = howOfJudge(pkg, one)
    return how?.kind === 'model' ? [how.role] : []
  })
  return { works: Object.hasOwn(pkg.agents, agent) ? pkg.agents[agent]!.model : null, judge: [...new Set(judge)] }
}

interface Around {
  versions: readonly ModelVersionRow[]
  /** The models of the area by their roles. */
  models: Readonly<Record<string, ModelChoice>>
  roles: ReturnType<typeof rolesAround>
  timeZone: string
}

/** The oldest first. A model that works for the agent and judges too stands there once, as the one that works. */
export function changesAround({ versions, models, roles, timeZone }: Around): ModelChange[] {
  const placesOf = (names: readonly string[]) => new Map(names.flatMap((role) => (Object.hasOwn(models, role) ? everyModel(models[role]!) : [])).map(({ connection, model }) => [JSON.stringify([connection, model]), { connection, model }]))
  const works = placesOf(roles.works === null ? [] : [roles.works])
  const judging = [...placesOf(roles.judge)].filter(([key]) => !works.has(key))
  return [...[...works].map(([, place]) => ({ place, judges: false })), ...judging.map(([, place]) => ({ place, judges: true }))].flatMap(({ place, judges }) =>
    changesOfVersions(versions.filter(({ connection, model }) => connection === place.connection && model === place.model)).map(({ at, version, before }) => ({ at, day: dayOf(at, timeZone), model: place.model, version, before, judges })),
  ).toSorted((a, b) => a.at.getTime() - b.at.getTime())
}
