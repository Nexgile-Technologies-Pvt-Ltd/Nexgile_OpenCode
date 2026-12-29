/**
 * What a Runtime tells of its areas beside the counts of each day (OBS-5, docs/agents/all-runtimes.md): the work that waits for people, the
 * budget, and which numbers its administrator keeps back. Numbers, days and times only, and the address of its Console when the settings say so. No
 * text of a case, and nobody's name, has a place here.
 */
import { z } from 'zod'

/**
 * The numbers that the settings of a Runtime can keep back (`studio.keepsBack`). `runs`: how many runs began and ended. `failed`: how many of them
 * failed. `cost`: what the models cost. `waiting`: the runs that wait for a person, and since when. `quality`: what judges said of the samples.
 * `budget`: what an area may spend and has spent. `agents`: what each agent did, when it worked last and whether it answers.
 */
export const STUDIO_LINK_NUMBERS = ['runs', 'failed', 'cost', 'waiting', 'quality', 'budget', 'agents'] as const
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

export const StudioLinkAreaNow = z.object({
  id: AreaId,
  /** Null: the Runtime keeps it back. */
  waiting: StudioLinkWaiting.nullable(),
  /** Null: the area has none, or the Runtime keeps it back. */
  budget: StudioLinkAreaBudget.nullable(),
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
