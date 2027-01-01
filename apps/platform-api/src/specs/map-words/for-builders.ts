/**
 * What the words of a work item mean, for the brief of the agent that builds it (USE, #2431, docs/specs/terms.md#in-the-brief-of-a-work-item). Without it an agent reads "active customer" in a requirement
 * and has to guess a period, or to ask a person for what stands in the company map.
 *
 * A brief goes into a workspace that several people can open, and from there into code. So it has only what every colleague may see of the map, whoever asked for the work, as the exported
 * `glossary.md` has: nothing of a source that is open for some people alone, and no line that names a source. A value of a number is in none. The words that the project agreed on go first.
 */
import type { OrgTx } from '@nexgile/db'
import { termsOfMap } from '@nexgile/spec-model/map-words'
import { mapTermId, TERM_LANGUAGES, TERM_LIMITS, termsBriefLines, termsUsedIn } from '@nexgile/spec-model/terms'
import { memberNow } from '../../authz/own-roles.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { projectWritingStandard } from '../templates.ts'
import { type TermsEnv, usableTerms } from '../terms.ts'
import { wordsForAnybody } from './export.ts'

/** Characters of the texts that are looked through, the first texts first. */
const READ_CHARS = 400_000

/** `texts`: the brief, then what else the agent gets to read. Null: the map is off, whoever asked is no member, or no word of the texts is on a list. */
export async function wordsOfBrief(tx: OrgTx, env: TermsEnv, about: { projectId: string; viewerId: string; texts: readonly string[] }): Promise<string | null> {
  if (!env.flagEnabled(COMPANY_MAP_FLAG, { orgId: tx.orgId }) || !(await memberNow(tx, about.viewerId))) return null
  const own = await usableTerms(tx, env, about.projectId)
  const { language } = await projectWritingStandard(tx, about.projectId)
  const ofMap = termsOfMap(await wordsForAnybody(tx, (env.now ?? Date.now)()), own.filter(({ entry }) => entry === undefined), TERM_LANGUAGES.find((one) => one === language) ?? 'en')
  // a term that was taken over into the map is there as its entry already
  const onMap = new Set(ofMap.map(({ id }) => id))
  const left = own.filter(({ entry }) => entry === undefined || !onMap.has(mapTermId(entry)))
  if (ofMap.length + left.length === 0) return null
  let room = READ_CHARS
  const texts = about.texts.flatMap((text) => {
    const read = text.slice(0, room)
    room -= read.length
    return read === '' ? [] : [read]
  })
  const lines = termsBriefLines([...termsUsedIn(texts, left), ...termsUsedIn(texts, ofMap, TERM_LIMITS.promptMapWords)])
  return lines.length > 0 ? lines.join('\n') : null
}
