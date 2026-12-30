/** The first question of everything that somebody does with a knowledge base: is it there for them, and may they do this? */
import type { OutsideIndex } from '../search/index.ts'
import { IndexAway, StoreProblem } from '../search/stores/index.ts'
import { type AreaTx, type BaseRow, getBase, getVersion, type HowHeld, type SearchSettings, type VersionRow } from '../store/index.ts'
import { type Asker, type BaseRights, rightsOf } from './rights.ts'

/**
 * - `not_there`: there is no such base, document, version or change, or it is not for this one
 * - `not_allowed`: they see the base, and may not do this
 * - `exists`: another base has this id
 * - `too_many`: there are as many bases as there may be
 * - `too_many_files`: so many files of the same one are on their way that this one has to wait
 * - `area_full`: the files of the area take all the room that its settings give them
 * - `runtime_full`: the storage of the whole Runtime is full, where it has a limit
 * - `in_use`: agents search in the base, so it cannot go
 * - `has_index`: a connection says that it is searched in an index of the company, or keeps one there, and has to go first
 * - `has_graph`: a connection says that its facts lie in a Neo4j of the customer, or are asked together with one, and has to go first
 * - `bad_file`: a file of the change is not there, or it was refused. `file_too_large` says that of its size
 * - `twice`: a change names one document two times
 * - `not_waiting`: this version cannot be approved: it is an older one, it was refused, or this base asks for no approval
 * - `is_gone`: the documents of this version were deleted, because it is too old, or because the base was deleted that had this name before
 * - `no_difference`: the newest version has exactly these documents
 * - `bad_day`: the last day of an approval is over already
 * - `bad_settings`: the base cannot be searched in this way
 * - `changed`: somebody else has changed the settings, or one of these documents, since this one has seen them
 * - `bad_question`: a question cannot be kept like this
 * - `bad_place`: the document that it names, or the text, is not in the version that answers, or this one may not read it
 * - `too_many_questions`: the base has as many known questions as there may be
 * - `bad_source`: a source cannot be read like this
 * - `host_inside`: a first page is in the company's own network, and nobody has allowed its host. `host_never`: nothing there is ever asked
 * - `bad_sign_in`: this connection is not there, cannot sign in for a page, or is for another site
 * - `source_exists`: another source of the base begins with the same pages
 * - `too_many_sources`: the base has as many sources as there may be
 * - `from_source`: a source brings the text of this document, and would write over another one
 * - `nothing_to_measure`: no version answers yet, or no question has a right part
 * - `stands_outside`: the documents of this base stand in an index of the company, and nobody changes them here
 * - `system_away`: a document system does not answer now. `system_wrong`: somebody has to put something right at its connection before it does
 * - `place_gone`: what somebody has chosen there is not there, or the account may not read it
 * - `rights_there`: another system says who may read this document, and nobody changes that here
 * - `no_browser`: this area has no browser in which a source could open pages
 * - `area_stopped`: the area is stopped, so nobody asks a website for it
 * - `too_many_tries`: this area tries as many pages at the same moment as it may
 * - `index_away`: that index does not answer now. `index_wrong`: somebody has to put something right before it does
 */
export type BaseRefusal = 'bad_place' | 'bad_source' | 'host_inside' | 'host_never' | 'bad_sign_in' | 'system_away' | 'system_wrong' | 'place_gone' | 'rights_there' | 'source_exists' | 'too_many_sources' | 'from_source' | 'not_there' | 'not_allowed' | 'exists' | 'too_many' | 'too_many_files' | 'area_full' | 'runtime_full' | 'in_use' | 'has_index' | 'has_graph' | 'bad_file' | 'file_too_large' | 'twice' | 'not_waiting' | 'is_gone' | 'no_difference' | 'bad_day' | 'bad_settings' | 'changed' | 'bad_question' | 'too_many_questions' | 'nothing_to_measure' | 'stands_outside' | 'index_away' | 'index_wrong' | 'no_browser' | 'area_stopped' | 'too_many_tries'

export class BaseRefused extends Error {
  override readonly name = 'BaseRefused'
  constructor(
    readonly code: BaseRefusal,
    message: string,
  ) {
    super(message)
  }
}

const NOT_THERE = 'There is no such knowledge base, or it is not for you.'
const listed = (roles: readonly string[]): string => [...new Set(roles)].join(', ')
const NEEDS: Record<keyof BaseRights, (base: BaseRow) => string> = {
  see: () => NOT_THERE,
  search: ({ owner, editors, searchers }) => `Only these roles read in this knowledge base: ${listed([owner, ...editors, ...searchers])}.`,
  change: ({ owner, editors }) => `Only these roles change the documents of this knowledge base: ${listed([owner, ...editors, 'administrator'])}.`,
  set: ({ owner }) => `Only its owner (${owner}) or an administrator may do this.`,
  give: () => 'Only an administrator gives a knowledge base another owner.',
  approve: ({ owner }) => `Only a person who is the owner of this knowledge base (${owner}) may say this.`,
}

/** The base with what this one may do there. For whoever may not see it, it is not there. */
export async function baseFor(tx: AreaTx, asker: Asker, id: string, needs: keyof BaseRights, { orElse, ...held }: HowHeld & { orElse?: keyof BaseRights } = {}): Promise<{ base: BaseRow; may: BaseRights }> {
  const base = await getBase(tx, id, held)
  const may = base && rightsOf(base, asker)
  if (!base || !may!.see) throw new BaseRefused('not_there', NOT_THERE)
  if (!may![needs] && !(orElse && may![orElse])) throw new BaseRefused('not_allowed', NEEDS[needs](base))
  return { base, may: may! }
}

/** For a base whose documents stand in an index of the company. `what`: what cannot be done here. */
export const standsOutside = ({ title, index }: Pick<OutsideIndex, 'title' | 'index'>, what: string): BaseRefused =>
  new BaseRefused('stands_outside', `The documents of this knowledge base stand in the index "${index}" of ${title}, which belongs to the company and which the Runtime only reads. ${what}`)

/** How a base is searched whose documents stand in an index of the company: as the version says that answers, when there ever was one. */
export const settingsOutside = async (tx: AreaTx, base: BaseRow): Promise<SearchSettings | null> => (base.inUse === base.startsAfter ? base.settings : (await getVersion(tx, base.id, base.inUse))!.settings)

/** What an index of the company answered in place of what was asked for. */
export async function fromOutside<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof IndexAway || error instanceof StoreProblem) throw new BaseRefused(error instanceof IndexAway && error.mayPass ? 'index_away' : 'index_wrong', error.message)
    throw error
  }
}

/** The version that somebody reads: the one that answers, or the one that they name. One that waits, or was refused, is only for those who change documents. */
export async function editionFor(tx: AreaTx, base: BaseRow, may: BaseRights, number: number | undefined): Promise<number> {
  return number === undefined || (number === base.inUse && number !== base.startsAfter) ? base.inUse : (await versionFor(tx, base, may, number)).number
}

/** One with its documents. */
export async function versionFor(tx: AreaTx, base: BaseRow, may: BaseRights, number: number): Promise<VersionRow> {
  if (number > 0 && number <= base.startsAfter) throw new BaseRefused('is_gone', `Version ${number} is of an earlier knowledge base with this name, which was deleted with all of its documents.`)
  const version = await getVersion(tx, base.id, number)
  if (!version || (version.answersFrom === null && !may.change)) throw new BaseRefused('not_there', 'There is no version with this number.')
  if (version.isGone) throw new BaseRefused('is_gone', `Version ${number} is too old: its documents were deleted after ${base.keepDays} days.`)
  return version
}
