/**
 * What a Runtime tells of its areas beside the counts of each day (OBS-5, docs/agents/all-runtimes.md): the work that waits for people, the
 * budget, and which numbers its administrator keeps back. Numbers, days and times only, and the address of its Console when the settings say so. No
 * text of a case has a place here, and a name only where an administrator of the area has said so (`StudioLinkFact`).
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'
import { StudioLinkFacts } from './proofs.ts'
import { TELLS_USE } from './tells-use.ts'

/**
 * The numbers that the settings of a Runtime can keep back (`studio.keepsBack`). `runs`: how many runs began and ended. `failed`: how many of them
 * failed. `cost`: what the models cost, and their prices. `waiting`: the runs that wait for a person, and since when. `quality`: what judges said of the samples, and how often
 * a model is right about the rules in words (GRD-4).
 * `budget`: what an area may spend and has spent. `agents`: what each agent did, when it worked last and whether it answers. `proofs`: how many events of
 * each kind the record holds that prove a rule of a ready set (SAF-8), and how the settings stand that such a rule asks for (`proofs.ts`).
 */
export const STUDIO_LINK_NUMBERS = ['runs', 'failed', 'cost', 'waiting', 'quality', 'budget', 'agents', 'proofs'] as const
export type StudioLinkNumber = (typeof STUDIO_LINK_NUMBERS)[number]
/** Those that stand in the lines of a day. */
export const STUDIO_LINK_DAY_NUMBERS = ['runs', 'failed', 'cost', 'quality'] as const satisfies readonly StudioLinkNumber[]
export type StudioLinkDayNumber = (typeof STUDIO_LINK_DAY_NUMBERS)[number]

const Count = z.int().min(0).max(1_000_000_000)
/** US dollars. */
export const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/)
const AreaId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)

/** A list of words of which a newer program can know more. Those that this side does not know are left out. */
const words = <T extends string>(all: readonly T[]) => z.array(z.string().max(100)).max(100).transform((said) => all.filter((one) => said.includes(one)))

/** What judges said of the sample of a day. `sum`: of the scores from 1 to 5, so the average of several days can be made. */
export const StudioLinkQuality = z.object({ judged: Count, sum: Usd })
export type StudioLinkQuality = z.infer<typeof StudioLinkQuality>
export const KeptBackOfDay = words(STUDIO_LINK_DAY_NUMBERS)

/** Runs for real work that wait for a person. `since`: when the one that has waited longest began to wait. */
export const StudioLinkWaiting = z.object({ runs: Count, since: z.iso.datetime({ offset: true }).nullable() })
export type StudioLinkWaiting = z.infer<typeof StudioLinkWaiting>
/** What the models of a whole area may cost, and have cost, in the month or the day that is not over yet. The days are those of the area's time zone. */
export const StudioLinkAreaBudget = z.object({ per: z.enum(['day', 'week', 'month']), from: z.iso.date(), to: z.iso.date(), usedUsd: Usd, mostUsd: Usd })
export type StudioLinkAreaBudget = z.infer<typeof StudioLinkAreaBudget>

const Time = z.iso.datetime({ offset: true })
/** A count of the record ends here: it is this many, or more. */
export const STUDIO_LINK_PROOFS_MOST = 1_000_000
/**
 * What the record of an area holds that proves a rule of a ready set for a law (SAF-8, docs/agents/rules-for-laws.md): how many events of a kind, and when
 * the first and the last one was. Only a Runtime tells it that holds a version of the content rules with such a set.
 */
export const StudioLinkProofs = z.object({
  /** When the Runtime counted. */
  at: Time,
  events: z.array(z.object({ type: z.string().regex(/^[a-z][a-z_.]{0,99}$/), count: Count, first: Time, last: Time })).max(100),
  /** Runs whose record was deleted because its time was over: what they did can be proved no more. */
  deletedRuns: Count,
  /** For so many days the record of a run stays. Null: for ever. */
  keepsDays: z.int().min(1).max(100_000).nullable(),
  /** The newest signed list over the record. Null: nothing is signed there. */
  list: z.object({ number: Count, digest: z.string().regex(/^[0-9a-f]{64}$/), at: Time }).nullable(),
})
export type StudioLinkProofs = z.infer<typeof StudioLinkProofs>

/**
 * How often a model was right about one rule in words (GRD-4, docs/agents/checks-by-a-model.md): it was asked about texts of which we know the answer. `digest` is
 * of the words of the rule and of its texts, so no word of a rule goes to Studio, and one that was written anew since has none.
 */
export const StudioLinkMeasured = z.object({ digest: z.string().regex(/^[0-9a-f]{64}$/), of: Count, right: Count, missed: Count, wrongAlarms: Count, notJudged: Count, p95Ms: Count, costUsd: Usd.nullable(), at: Time })
export type StudioLinkMeasured = z.infer<typeof StudioLinkMeasured>
export const STUDIO_LINK_JUDGES_MOST = { judges: 20, measured: 200 } as const
/** A model of an area that judges texts by rules in words. `prices`: US dollars for a million tokens, null when nobody has said them or the Runtime keeps back what the models cost. */
export const StudioLinkJudge = z.object({
  role: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/), prices: z.object({ input: Usd, output: Usd }).nullable(), measured: z.array(StudioLinkMeasured).max(STUDIO_LINK_JUDGES_MOST.measured),
})
export type StudioLinkJudge = z.infer<typeof StudioLinkJudge>

/**
 * What programs can use in an area (TLK-3, docs/agents/ready-code.md), so that Studio can show code that works there. `has`: which of these parts it has.
 * `open`: what an administrator has opened over A2A, and the last part of its address. Only names of the packages are in it.
 */
export const STUDIO_LINK_PROGRAM_PARTS = ['chat', 'files', 'a2a'] as const
export const STUDIO_LINK_OPEN_MOST = 500
const NameInPackage = z.string().max(100).regex(ID_PATTERN)
export const StudioLinkOpen = z.object({ kind: z.enum(['workflow', 'agent']), package: NameInPackage, name: NameInPackage, address: z.string().regex(/^[a-z0-9][a-z0-9-]{0,199}$/) })
export type StudioLinkOpen = z.infer<typeof StudioLinkOpen>
export const StudioLinkPrograms = z.object({ has: words(STUDIO_LINK_PROGRAM_PARTS), open: z.array(StudioLinkOpen).max(STUDIO_LINK_OPEN_MOST) })
export type StudioLinkPrograms = z.infer<typeof StudioLinkPrograms>

export const StudioLinkAreaNow = z.object({
  id: AreaId,
  /** Null: the Runtime keeps it back. */
  waiting: StudioLinkWaiting.nullable(),
  /** Null: the area has none, or the Runtime keeps it back. */
  budget: StudioLinkAreaBudget.nullable(),
  /** Left out: no version with a ready set for a law holds there, the Runtime keeps it back, or its program is older than this. */
  proofs: StudioLinkProofs.optional(),
  /** How the settings, the people and the keys of the area stand. Left out as `proofs`. */
  facts: StudioLinkFacts.optional(),
  /** The models that judge by rules in words. Left out: the area lacks the part `organization_rules`, the Runtime keeps back `quality`, or its program is older than this. */
  judges: z.array(StudioLinkJudge).max(STUDIO_LINK_JUDGES_MOST.judges).optional(),
  /** What the area lets Studio know of the use of its agents (`use.ts`). What is less than before, Studio forgets at once. Left out: the program is older than this. */
  use: z.enum(TELLS_USE).optional(),
  /** Whether the area lets Studio know its databases (CMP-3, `sources.ts`). Left out: it does not, or the Runtime is older. */
  sources: z.boolean().optional(),
  /** Left out: the area lacks the part `programs`, Studio does not learn where this Runtime is (`studio.tellsConsole`), or its program is older than this. */
  programs: StudioLinkPrograms.optional(),
})
export type StudioLinkAreaNow = z.infer<typeof StudioLinkAreaNow>
/** Where people open the Console of a Runtime. It becomes a link in Studio, so it is a page of the web, and there is nothing in it but a place. */
export const ConsoleAddress = z.url({ protocol: /^https?$/ }).max(300).refine((text) => {
  // what is no address at all has been refused above
  if (!URL.canParse(text)) return true
  const { username, password, search, hash } = new URL(text)
  return username + password + search + hash === ''
}, 'has more in it than a place')
/**
 * All areas of the Runtime, each time. One that is missing is not in its settings any more. `console`: left out unless `studio.tellsConsole` says so,
 * because the name of a server inside a company is something that Studio does not need.
 */
export const StudioLinkNow = z.object({ keepsBack: words(STUDIO_LINK_NUMBERS), areas: z.array(StudioLinkAreaNow).max(200), console: ConsoleAddress.nullish() })
export type StudioLinkNow = z.infer<typeof StudioLinkNow>
/**
 * What Studio answers. `costCounts`: a budget of a unit of the organisation counts what the models cost in this Runtime (docs/agents/units.md). No
 * setting of one Runtime takes its cost out of such a budget: it goes to Studio then with the mark `cost` in `keptBack`, and Studio shows it nowhere.
 */
export const StudioLinkNowTold = z.object({ costCounts: z.boolean().optional() })
export type StudioLinkNowTold = z.infer<typeof StudioLinkNowTold>
