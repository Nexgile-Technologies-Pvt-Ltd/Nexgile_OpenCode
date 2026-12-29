/**
 * Whether a stop goes by a name that its area has now (#2096). One with a wrong name is set all the same, because it may be meant for what comes with
 * the next release. Until then it holds nothing, and whoever stops something in a hurry has to hear that.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { closest } from '@nexgile/agent-spec/expr'
import type { NewStop } from './switches.ts'

/** What a stop finds by its name alone. A run and a release are looked up before the stop is set. */
const NAMED = ['agent', 'workflow', 'tool', 'connection', 'model'] as const
type Named = (typeof NAMED)[number]
export const goesByName = (covers: string): covers is Named => (NAMED as readonly string[]).includes(covers)

/** What the area has now. */
export interface NamesNow {
  /** Those of new runs, and of every run that is still open. */
  packages: readonly AgentPackage[]
  /** The connections of the area to business systems and to models. */
  connections: readonly string[]
  /** Each model that can be asked, with its role. */
  models: ReadonlyArray<{ role: string; model: string }>
  /** False: something could not be read, so a name that is not here may be there. */
  isWhole: boolean
}

export interface Covered {
  /** False: nothing in the area has this name now. Null: nobody can say it now. */
  covered: boolean | null
  /** For whoever set the stop. Null: it covers something, so there is nothing to say. */
  message: string | null
  /** What they probably meant. */
  didYouMean: { covers: Named; id: string } | null
}
const COVERED: Covered = { covered: true, message: null, didYouMean: null }

/** By each name that a stop can have: what people call it beside that. */
function namesOf({ packages, connections, models }: NamesNow): Record<Named, Map<string, string | null>> {
  const titled = (parts: (pkg: AgentPackage) => Array<Record<string, { title?: string }>>) => new Map(packages.flatMap((pkg) => parts(pkg).flatMap((part) => Object.entries(part).map(([id, { title = null }]) => [id, title] as const))))
  return {
    agent: titled(({ agents }) => [agents]),
    workflow: titled(({ workflows }) => [workflows]),
    tool: titled(({ reads, actions }) => [reads, actions]),
    // a stop holds by the name that a package uses, and by the one of the area behind it
    connection: new Map([...packages.flatMap((pkg) => Object.keys(pkg.connections?.connections ?? {})), ...connections].map((name) => [name, null])),
    // with the role that names it first
    model: new Map(models.filter(({ model }, at) => models.findIndex((one) => one.model === model) === at).map(({ role, model }) => [model, role])),
  }
}

/** `letter-reader` of `refund/letter-reader`: people write the package before it, or the maker of a model. */
const last = (name: string): string => name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf(':')) + 1).toLowerCase()

function likeIt(id: string, names: ReadonlyMap<string, string | null>): string | null {
  const wanted = id.toLowerCase()
  const byTitle = [...names].find(([, title]) => title?.toLowerCase() === wanted)?.[0]
  return byTitle ?? [...names.keys()].find((name) => last(name) === last(id)) ?? closest(id, names.keys()) ?? closest(last(id), names.keys())
}

const ONE: Record<Named, string> = { agent: 'an agent', workflow: 'a workflow', tool: 'a tool', connection: 'a connection', model: 'a model' }

/** `now` null: nobody could look. */
export function coveredBy({ covers, id }: Pick<NewStop, 'covers' | 'id'>, now: NamesNow | null): Covered {
  if (id === null || !goesByName(covers)) return COVERED
  const names = now && namesOf(now)
  if (names?.[covers].has(id)) return COVERED
  const elsewhere = names && NAMED.find((kind) => names[kind].has(id))
  const like = elsewhere ? id : names && likeIt(id, names[covers])
  const didYouMean = like ? { covers: elsewhere ?? covers, id: like } : null
  const says = now?.isWhole
    ? `No ${covers} of this area is called ${JSON.stringify(id)} now, so this stop holds nothing yet. It holds as soon as there is one.`
    : `Nobody can say now whether ${ONE[covers]} of this area is called ${JSON.stringify(id)}. If there is one, the stop holds it.`
  return { covered: now?.isWhole ? false : null, message: `${says}${didYouMean ? ` Did you mean the ${didYouMean.covers} ${JSON.stringify(didYouMean.id)}?` : ''}`, didYouMean }
}
