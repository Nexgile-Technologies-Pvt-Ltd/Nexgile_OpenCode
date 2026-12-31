/**
 * A change of a page or of a blog post, as Confluence takes it: the whole of it goes over the line, with the number that comes next. Confluence takes it only
 * while nobody else has taken that number, so nothing is overwritten in silence. The line for its history has the number of the attempt in it, and by that a change
 * of ours is found again.
 */
import { ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, isText } from '../common.ts'
import type { FunctionParts, PrepareParts } from '../index.ts'
import { type Asks, itsNumber, NOUNS, openPage, type Page, type Version, type Way } from './shared.ts'

type Run = FunctionParts['run']
/** The page right before it is changed. `ChangedThere`: somebody was faster. */
export async function beforeChange(way: Way, { input, run, ask }: Pick<PrepareParts, 'input' | 'run' | 'ask'>): Promise<Page> {
  const page = await openPage(way, { ask }, itsNumber(way, input))
  if (isText(run.version) && String(page.last.number) !== run.version) throw new ChangedThere(`The ${NOUNS[way.kind]} in ${way.system} has version ${page.last.number} by now, and version ${run.version} was read. Nothing was written.`)
  return page
}
export const markOf = ({ attempt }: Run): string => `[${attempt}]`
export const nextVersion = (way: Way, { id, title, last }: Pick<Page, 'id' | 'title' | 'last'>, text: Json, { message, above }: { message: string; above: string | null }): JsonObject => ({
  id, ...(way.isCloud ? { status: 'current', ...(above !== null && { parentId: above }) } : { type: way.kind === 'post' ? 'blogpost' : 'page', ...(above !== null && { ancestors: [{ id: above }] }) }), title, body: way.closed(text), version: { number: last.number + 1, message },
})
/** The versions that this attempt has made: one, or none. */
export async function ourVersions(way: Way, parts: Asks, page: string, run: Run): Promise<Version[]> {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  return (await way.versions(parts, page, ({ at }) => Date.parse(at) >= from)).filter(({ message }) => message.includes(markOf(run)))
}
