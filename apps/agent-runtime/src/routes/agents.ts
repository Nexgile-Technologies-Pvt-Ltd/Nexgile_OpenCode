/** The agents of an area, what each may do and did, and what the models cost. docs/agents/console.md shows the pages that use them. */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { sum } from '@nexgile/agent-runtime/models'
import { type AreaTx, BESIDE_RUNS, getArea, listAgentActions, sumCosts, sumCostsBesideRuns } from '@nexgile/agent-runtime/store'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import { AGENT_PROBLEMS, type AgentOverview, overviewOf } from '../agents/overview.ts'
import { agentsInUse, teamOf } from '../agents/in-use.ts'
import { personalDataOf } from '../agents/personal-data.ts'
import { rightsOf } from '../agents/rights.ts'
import { HttpError } from '../http/errors.ts'
import { Day, Id, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'

const WHO = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const DAY_MS = 86_400_000
const ACTIONS_OF_DAYS = 30
const MOST_ACTIONS = 20
const MOST_DAYS = 92
/** Of the sums beside the runs: a few lines for each day, as long as an area can keep them. */
const MOST_DAYS_BESIDE = 3_660

const Named = z.object({ id: Id, title: z.string() })
/** In US dollars, as text. */
const Usd = z.string()

const Agent = z.object({
  package: z.string(),
  packageTitle: z.string(),
  id: Id,
  title: z.string(),
  /**
   * `native`: it runs in this Runtime, and only the gateway acts for it. `governed`: a program of another kit works as this agent through
   * the open door (docs/agents/open-door.md). Its reads and actions take the way of the gateway; its model, its instructions and its
   * steps are outside, and the Runtime promises nothing about them.
   */
  level: z.enum(['native', 'governed']),
  /**
   * Of a governed agent: `keys` are its access keys that are valid now, `runs` the runs that it began in the last 24 hours, and
   * `runsWithoutCase` those of them that are one call without a case id. Limits for a case do not hold for such calls, and no action
   * of them is checked against what the agent read before.
   */
  door: z.object({ keys: z.number(), runs: z.number(), runsWithoutCase: z.number() }).nullable(),
  /** The active one. When the package has none any more: the newest with an open run. */
  release: z.object({ id: Id, version: z.string(), isActive: z.boolean() }),
  /** Where it works, also those in which another agent asks it. */
  workflows: z.array(Named.extend({ openRuns: z.number() })),
  sponsor: z.object({ id: Id, name: z.string(), /** False: this person has no access to the area any more. */ isHere: z.boolean() }).nullable(),
  /** The last day on which it may work. */
  until: z.string().nullable(),
  /** `partly_stopped`: a tool, a connection or one of several workflows is stopped. */
  state: z.enum(['active', 'partly_stopped', 'stopped']),
  /** The stops that hold it, by their ids in `stops.list`. */
  stops: z.array(Id),
  /** The runs in which it asked a model today, and what these calls cost. */
  today: z.object({ runs: z.number(), costUsd: Usd, callsWithoutPrice: z.number() }),
  /** Open runs of the workflows in which it works. */
  openRuns: z.number(),
  /** The worst one first. */
  problems: z.array(z.enum(AGENT_PROBLEMS)),
  /** With the problem `base_closed`: the knowledge bases of the area, and the roles whose people may write to the agent and not search there. */
  closedBases: z.array(z.object({ base: z.string(), roles: z.array(z.string()) })).optional(),
  /**
   * The fields that its package marks as personal, by the business object, when one of its tools gives them or a step of a workflow hands
   * them on to it. `from` are the titles of these reads and actions. Free texts, such as a letter, are not in it.
   */
  personal: z.array(Named.extend({ fields: z.array(z.string()), from: z.array(z.string()) })),
})

const shown = ({ one: { agent, pkg, release, workflows }, identity, state, stops, today: { runs, costUsd, callsWithoutPrice }, openRuns, problems, closedBases, door }: AgentOverview): z.input<typeof Agent> => ({
  package: release.package, packageTitle: pkg.manifest.title, id: agent.id, title: agent.title, level: door ? 'governed' : 'native', door,
  release: { id: release.id, version: release.version, isActive: release.isActive }, workflows: workflows.map((one) => ({ ...one, openRuns: openRuns.get(one.id) ?? 0 })),
  sponsor: identity && { id: identity.sponsor, name: identity.sponsorName, isHere: identity.sponsorIsHere }, until: identity?.until ?? null,
  state, stops: stops.map(({ stopId }) => stopId), today: { runs, costUsd, callsWithoutPrice }, openRuns: [...openRuns.values()].reduce((sum, open) => sum + open, 0), problems, ...(closedBases.length > 0 && { closedBases }),
  personal: personalDataOf({ pkg, agent }).may,
})

const Limit = z.object({
  per: z.enum(['hour', 'day', 'week', 'month', 'case']),
  /** Who has this limit: each agent, each workflow, each person, or the whole area together. */
  for: z.enum(['agent', 'workflow', 'person', 'area']),
  /** Null: it counts how often it happens. */
  currency: z.string().nullable(),
  max: z.string(),
  /** Of workflows and people, what the one with the most has used. Null for a case: each has its own. */
  used: z.string().nullable(),
  workflow: z.string().nullable(),
  /** When the count begins again. */
  until: Time.nullable(),
  /** 80 % or more of it is used. */
  isNear: z.boolean(),
  isFull: z.boolean(),
})

const Tool = Named.extend({
  kind: z.enum(['read', 'action', 'rule']),
  description: z.string().nullable(),
  /** By the name of the package. Null for a rule. */
  connection: z.string().nullable(),
  /** The connection of the area behind it. Null: nobody gave it to this agent. */
  account: z.string().nullable(),
  /** The further sources of a read that asks several in one question. */
  also: z.array(z.object({ connection: z.string(), account: z.string().nullable() })),
  /** Only its helpers use it. */
  isForHelpers: z.boolean(),
  /** No policy of the package allows it, so it is always refused. */
  isRefused: z.boolean(),
  /** Of an action. */
  change: z
    .object({
      effect: z.enum(['reversible', 'compensated', 'final']),
      undo: Named.nullable(),
      /** Null: nobody has to say yes. `when`: `always`, or the condition as the package has it. */
      approval: z
        .object({
          when: z.string(), by: z.string(), people: z.number(),
          /** Small ones are added up, and somebody is asked when they are more than `over` together. `same`: what belongs together, as the package has it. */
          inParts: z.object({ over: z.string(), currency: z.string().nullable(), withinMs: z.number(), same: z.array(z.string()) }).nullable(),
          /** Somebody is asked when it goes somewhere else than before. `to` and `for`: where it goes and for whom, as the package has it. `asksFirst`: about the first one too. */
          asBefore: z.object({ to: z.array(z.string()), for: z.array(z.string()), withinMs: z.number(), asksFirst: z.boolean() }).nullable(),
          /** Who must not decide, because it is about them: where their email address stands, as the package has it. */
          neverBy: z.array(z.string()),
        })
        .nullable(),
      limits: z.array(Limit),
      /** Why it has no limit. */
      noLimit: z.string().nullable(),
    })
    .nullable(),
})

const OneAgent = Agent.extend({
  description: z.string().nullable(),
  mode: z.enum(['read', 'act']),
  /** The role of its model, and which one the area has for it. */
  model: z.object({ role: z.string(), connection: z.string().nullable(), name: z.string().nullable() }),
  /** What one step may cost and use at most. */
  step: z.object({ money: z.object({ amount: z.string(), currency: z.string() }), modelCalls: z.number(), toolCalls: z.number().nullable(), time: z.string().nullable() }),
  /** `package`: of an agent of another package. Null: of this one. */
  helpers: z.array(Named.extend({ package: z.string().nullable() })),
  askedBy: z.array(Named.extend({ package: z.string().nullable() })),
  tools: z.array(Tool),
  /** Its reads of which the package does not say whether they give personal data, by their titles. */
  personalUnsaid: z.array(z.string()),
  /** Agents of other packages with the same id. A stop of this agent holds them too. */
  sameName: z.array(z.object({ package: z.string(), packageTitle: z.string(), title: z.string() })),
  /** Its last actions in 30 days, the newest first. */
  actions: z.array(z.object({ id: Id, runId: Id, workflow: z.string(), action: z.string(), title: z.string().nullable(), state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown']), at: Time, endedAt: Time.nullable(), problem: z.string().nullable() })),
})

const Cost = z.object({
  costUsd: Usd,
  calls: z.number(),
  /** Calls whose model has no price. They are not in `costUsd`. */
  callsWithoutPrice: z.number(),
  runs: z.number(),
  tokensIn: z.number(),
  tokensOut: z.number(),
})
const whole = (least: number, most: number, usual: number) => z.coerce.number().int().min(least).max(most).default(usual)

const matches = (words: readonly string[], { one: { agent, pkg, release }, identity }: AgentOverview): boolean => {
  const text = [agent.title, agent.id, pkg.manifest.title, release.package, identity?.sponsorName ?? ''].map(lookedFor).join('\n')
  return words.every((word) => text.includes(word))
}

async function agentOf(runtime: Runtime, area: string, name: string, id: string) {
  const overview = await overviewOf(runtime, area)
  const found = overview.agents.find(({ one }) => one.release.package === name && one.agent.id === id)
  if (!found) throw new HttpError('not_found', 'No active release of this area has such an agent, and no open run.')
  return { overview, found }
}

/** The first and the last day, in the time zone of the area. */
const Days = z.object({ from: Day.optional(), to: Day.optional() })

async function daysAsked(tx: AreaTx, now: Date, query: z.infer<typeof Days>, most = MOST_DAYS): Promise<{ timeZone: string; today: string; from: string; to: string }> {
  const { timeZone } = (await getArea(tx))!
  const today = dayOf(now, timeZone)
  const to = query.to ?? today
  const from = query.from ?? to
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1
  if (days < 1) throw new HttpError('bad_request', 'The last day is before the first one.', { fields: [{ field: 'to', message: 'is before "from"' }] })
  if (days > most) throw new HttpError('bad_request', `These are ${days} days. Ask for ${most} at most.`, { fields: [{ field: 'from', message: `is more than ${most} days before "to"` }] })
  return { timeZone, today, from, to }
}

export const agentRoutes = [
  route({
    id: 'agents.list',
    method: 'GET',
    path: '/api/v1/areas/:area/agents',
    who: WHO,
    summary: 'The agents of the active releases, and of those with open runs: who answers for each, whether something stops it, what it did and cost today, and what is wrong with it.',
    query: z.object({
      /** Words of its name, its package or the person who answers for it. */
      search: Search.optional(),
      only: z.enum(['problems', 'stopped', 'limits', 'personal']).optional(),
      /** How many to pass over. */
      from: whole(0, 1_000_000, 0),
      limit: whole(1, 200, 100),
    }),
    answer: z.object({
      /** Today in the time zone of the area. */
      day: z.string(),
      timeZone: z.string(),
      agents: z.array(Agent),
      /** How many this question finds, on all pages. */
      found: z.number(),
      /** Of the whole area. */
      all: z.number(),
      withProblems: z.number(),
      stopped: z.number(),
      /** At least 80 % of a limit is used. */
      nearLimits: z.number(),
      /** Their packages say that they may read personal data. */
      readPersonal: z.number(),
      /** Runs of the area that are not over. */
      openRuns: z.number(),
    }),
    async handle({ runtime, area, query: { search, only, from, limit } }) {
      const { day, timeZone, agents, openRuns } = await overviewOf(runtime, area)
      const words = lookedFor(search ?? '').split(/\s+/)
      const hasProblem = ({ problems }: AgentOverview) => problems.length > 0
      const isStopped = ({ state }: AgentOverview) => state !== 'active'
      const isNearLimit = ({ problems }: AgentOverview) => problems.includes('limit_near') || problems.includes('limit_full')
      const isPersonal = ({ one }: AgentOverview) => personalDataOf(one).may.length > 0
      const fits = only === undefined ? () => true : { problems: hasProblem, stopped: isStopped, limits: isNearLimit, personal: isPersonal }[only]
      const found = agents.filter((one) => fits(one) && matches(words, one))
      return { day, timeZone, agents: found.slice(from, from + limit).map(shown), found: found.length, all: agents.length, withProblems: agents.filter(hasProblem).length, stopped: agents.filter(isStopped).length, nearLimits: agents.filter(isNearLimit).length, readPersonal: agents.filter(isPersonal).length, openRuns }
    },
  }),
  route({
    id: 'agents.get',
    method: 'GET',
    path: '/api/v1/areas/:area/agents/:package/:agent',
    who: WHO,
    summary: 'One agent: what its package lets it do, its limits with how much of them is used, and its last actions.',
    params: z.object({ area: z.string(), package: Id, agent: Id }),
    answer: z.object({ day: z.string(), timeZone: z.string(), /** Runs of the area that are not over. */ openRuns: z.number(), agent: OneAgent }),
    async handle({ runtime, area, params }) {
      const { overview, found } = await agentOf(runtime, area, params.package, params.agent)
      const { one, identity } = found
      const { agent, pkg } = one
      const since = new Date(runtime.clock.now().getTime() - ACTIONS_OF_DAYS * DAY_MS)
      const actions = await runtime.store.inArea(area, (tx) => listAgentActions(tx, { package: params.package, id: agent.id }, { since, limit: MOST_ACTIONS }), 'agents.actions')
      const model = runtime.areaSettings.of(area, 'models')[agent.model]
      return {
        day: overview.day, timeZone: overview.timeZone, openRuns: overview.openRuns,
        agent: {
          ...shown(found),
          description: agent.description ?? null, mode: agent.mode,
          model: { role: agent.model, connection: model?.connection ?? null, name: model?.model ?? null },
          step: { money: { amount: agent.budget.money.amount, currency: agent.budget.money.currency }, modelCalls: agent.max_model_calls, toolCalls: agent.max_tool_calls ?? null, time: agent.timeout ?? null },
          ...teamOf(one, overview.agents.map((other) => other.one)),
          tools: rightsOf(one, overview.limits, identity?.connections ?? null), personalUnsaid: personalDataOf(one).unsaid,
          sameName: overview.agents.filter((other) => other !== found && other.one.agent.id === agent.id).map(({ one: other }) => ({ package: other.release.package, packageTitle: other.pkg.manifest.title, title: other.agent.title })),
          actions: actions.map(({ attemptId, action, ...rest }) => ({ id: attemptId, action, title: pkg.actions[action]?.title ?? null, ...rest })),
        },
      }
    },
  }),
  route({
    id: 'costs.list',
    method: 'GET',
    path: '/api/v1/areas/:area/costs',
    who: WHO,
    summary: `What the calls of models cost by day, agent, workflow and model, counted from the record of the runs. Of today, when no days are given; ${MOST_DAYS} days at most.`,
    query: Days,
    answer: z.object({
      timeZone: z.string(),
      today: z.string(),
      from: z.string(),
      to: z.string(),
      total: Cost,
      /** Only days with calls. */
      days: z.array(Cost.extend({ day: z.string() })),
      /** The dearest first, as in the next two. `title` is null when no release in use has it. */
      agents: z.array(Cost.extend({ package: z.string(), agent: z.string(), title: z.string().nullable() })),
      workflows: z.array(Cost.extend({ package: z.string(), workflow: z.string(), title: z.string().nullable() })),
      models: z.array(Cost.extend({ connection: z.string().nullable(), model: z.string().nullable() })),
    }),
    async handle({ runtime, area, query }) {
      const agents = await agentsInUse(runtime, area)
      const { costs, ...days } = await runtime.store.inArea(area, async (tx) => {
        const days = await daysAsked(tx, runtime.clock.now(), query)
        return { ...days, costs: await sumCosts(tx, days) }
      }, 'costs.list')
      const titles = new Map(agents.flatMap(({ release, agent, pkg }) => [[`agent ${release.package}/${agent.id}`, agent.title] as const, ...Object.values(pkg.workflows).map(({ id, title }) => [`workflow ${release.package}/${id}`, title] as const)]))
      return {
        ...days, ...costs,
        agents: costs.agents.map((row) => ({ ...row, title: titles.get(`agent ${row.package}/${row.agent}`) ?? null })),
        workflows: costs.workflows.map((row) => ({ ...row, title: titles.get(`workflow ${row.package}/${row.workflow}`) ?? null })),
      }
    },
  }),
  route({
    id: 'costs.beside_runs',
    method: 'GET',
    path: '/api/v1/areas/:area/costs/beside-runs',
    who: WHO,
    summary: `What models cost that no run of an agent has asked, such as judges, questions about a run, checks of texts and pages that are read, by what they were asked for. None of it is in the route \`costs.list\`, in the reports of the use or in a budget. Of today, when no days are given; ${MOST_DAYS_BESIDE} days at most.`,
    query: Days,
    answer: z.object({
      timeZone: z.string(),
      today: z.string(),
      from: z.string(),
      to: z.string(),
      /** The first day of which these numbers are there. Null: no day has any. */
      countedFrom: z.string().nullable(),
      /** US dollars, as decimal text. */
      costUsd: z.string(),
      /** The dearest first. Only what was asked in these days. */
      lines: z.array(z.object({ what: z.enum(BESIDE_RUNS), calls: z.number(), callsWithoutPrice: z.number(), tokensIn: z.number(), tokensOut: z.number(), costUsd: z.string() })),
    }),
    handle: ({ runtime, area, query }) => runtime.store.inArea(area, async (tx) => {
      const days = await daysAsked(tx, runtime.clock.now(), query, MOST_DAYS_BESIDE)
      const { countedFrom, lines } = await sumCostsBesideRuns(tx, days)
      return { ...days, countedFrom, costUsd: sum(lines.map(({ costUsd }) => costUsd)), lines }
    }, 'costs.beside_runs'),
  }),
]
