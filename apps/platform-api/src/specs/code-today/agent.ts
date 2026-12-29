/**
 * QAL-2: what an agent hears of the code of today with the text of a document. Asked whether a contract ends after 60 days today, it answered
 * from the rule ("on the 61st day"), while the project knew that the code does so after 45 and had the bug for it. `read_spec_document` says it
 * after the text, `search_specs` at a hit, and Ask the agent below the page that the person has open.
 */
import type { OrgTx } from '@nexgile/db'
import { codeTodayWords, isOtherToday } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type CodeTodayNote } from '@nexgile/platform-client/mcp-tools'
import { kindOfAnchorId, sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { translator } from '../doc-files/words.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { projectOfArea } from '../private-areas/store.ts'
import { todayFor } from './pages.ts'
import { placeKey } from './read.ts'

/**
 * The places of these documents where the code does something else than the text says, by document, in the order of the text; for one reader.
 * What a person keeps in their private area is no rule of the project, and the area behind it no project that can be asked: nothing is said of it.
 */
export async function codeTodayNotes(tx: OrgTx, userId: string, projectId: string, documents: ReadonlyArray<{ id: string; kind: string; markdown: string }>, at: Date): Promise<Map<string, CodeTodayNote>> {
  if (documents.length === 0 || (await projectOfArea(tx, projectId)) !== null) return new Map()
  for (const d of documents) if (d.kind === 'feature') await syncFeatureRules(tx, d.id, at)
  const today = await todayFor(tx, userId, projectId, documents.map((d) => d.id))
  if (today.size === 0) return new Map()
  const t = translator()
  return new Map(
    documents.flatMap((d) => {
      const places = sourceAnchorsOf(d.markdown, d.kind).flatMap((anchor) => {
        const known = (today.get(placeKey(d.id, anchor.id)) ?? []).filter(isOtherToday)
        const place = kindOfAnchorId(anchor.id) === 'heading' ? anchor.text : writtenAnchorId(anchor.id).id
        return known.length === 0 ? [] : [{ place: place.slice(0, SPECS_MCP_LIMITS.codeTodayPlaceChars), says: known.map((c) => codeTodayWords(c, t, (iso) => iso.slice(0, 10)).slice(0, SPECS_MCP_LIMITS.codeTodayChars)) }]
      })
      return places.length === 0 ? [] : [[d.id, { places: places.slice(0, SPECS_MCP_LIMITS.codeTodayPlaces), total: places.length }] as const]
    }),
  )
}
