/**
 * DGN-3: `propose_document` for an answer that writes how the features of one area work inside (docs/specs/recovery-runs.md#the-designs-of-the-features).
 *
 * - The call names one of these features; what its design is called follows from it. A design that the project has gets suggestions and no new document.
 * - Every open flag of the feature needs its entry in `open`. The section that begins the design is composed here from the flags as they are at this
 *   moment, so a question stands there in the words of its comment, none is left out in silence, and none that somebody decided meanwhile is called open.
 * - The end of the design says which text of the feature it was written for: that of a proposal, or of the document as this answer read it.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { designPageProblems } from '@nexgile/spec-model/design-pages'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { sectionHeadings } from '@nexgile/spec-model/feature-template'
import { isUnsettledHeading, restsOnMarkdown, unsettledHeading, unsettledMarkdown, withoutFlagKeys } from '@nexgile/spec-model/unsettled'
import { featuresToDesign, headingsOfDesign, type FeatureToDesign } from '../../specs/recovery/feature-designs.ts'
import { readJobs } from '../../specs/recovery/work-store.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import { McpToolFailure } from '../errors.ts'
import { refuseSecrets } from './create-knowledge-note.ts'
import type { McpToolDeps } from './define.ts'
import { quoted, withoutLines, type PageWork } from './design-page.ts'

type Asked = SpecsMcpToolInput<'propose_document'>
type Open = NonNullable<Asked['open']>

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The features of the answer's area, as they are now. */
const featuresOf = (tx: OrgTx, work: PageWork, userId: string): Promise<FeatureToDesign[]> => featuresToDesign(tx, { runId: work.runId, projectId: work.projectId, userId, isNew: work.isNew }, { id: work.areaId, key: work.page.key })

/** The feature that a call is about, by the name or the title of its design, or by its own. */
function named(features: readonly FeatureToDesign[], given: Pick<Asked, 'name' | 'title'>): FeatureToDesign {
  const found =
    features.find((f) => given.name !== undefined && (given.name === f.design.name || given.name === f.name)) ??
    features.filter((f) => same(given.title, f.design.title) || same(given.title, f.title)).find((_, __, all) => all.length === 1)
  if (found) return found
  throw new McpToolFailure('invalid_input', `name: this answer writes the designs of these features and nothing else: ${features.map((f) => `\`${f.design.name}\` (${f.title})`).join(', ') || 'none is left'}. Nothing was proposed.`)
}

const DAY = (at: Date) => at.toISOString().slice(0, 10)

/** Refuses a call that leaves out something open, or calls open what is not. Answers the open flags with what was said of each. Pure. */
export function openFlagsOf(feature: Pick<FeatureToDesign, 'flags'>, open: Open): Array<{ flag: FeatureToDesign['flags'][number]; said: Open[number] }> {
  const known = new Map(feature.flags.map((f) => [f.key, f]))
  const problems = open.flatMap(({ flag }, i): string[] => {
    const found = known.get(flag)
    if (!found) return [`open[${i}]: there is no open point \`${flag}\` at this feature.`]
    if (found.decision) return [`open[${i}]: \`${flag}\` ("${found.question}") was decided on ${DAY(found.decision.at)}${found.decision.answer === null ? '' : `: ${found.decision.answer}`}. Leave it out of \`open\`, and say in the design what the code does and where that is not what was decided.`]
    return open.findIndex((o) => o.flag === flag) === i ? [] : [`open[${i}]: \`${flag}\` is there twice.`]
  })
  const flags = feature.flags.filter((f) => f.decision === null)
  const left = flags.filter((f) => !open.some((o) => o.flag === f.key))
  if (left.length > 0) problems.push(`open: ${left.length === 1 ? 'one open point is' : `${left.length} open points are`} not named: ${left.map((f) => `\`${f.key}\` (${f.question})`).join('; ')}. A design begins with everything that nobody decided.`)
  if (problems.length > 0) throw new McpToolFailure('invalid_input', `${problems.join(' ')} Nothing was proposed.`)
  return flags.map((flag) => ({ flag, said: open.find((o) => o.flag === flag.key)! }))
}

const minuteOf = (at: Date, language: SpecLanguage) => `${new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(at)} UTC`

/** The call as it is about the design of one feature, with what is not settled at its beginning. */
export async function asFeatureDesign(deps: McpToolDeps, orgId: string, userId: string, work: PageWork, given: Asked): Promise<Asked> {
  if (given.type !== 'system_design' || given.change) throw new McpToolFailure('invalid_input', 'type: this answer writes the designs of features, and nothing else: system_design.')
  if (given.goesOn !== undefined || given.outline !== undefined) throw new McpToolFailure('invalid_input', 'goesOn, outline: the design of a feature is short. Propose the whole of it in one call.')
  if (/^ {0,3}(`{3,}|~{3,}) *component\b/m.test(given.markdown)) throw new McpToolFailure('invalid_input', 'markdown: leave out the `component` blocks. The parts are on the map already: link their pages.')
  refuseSecrets([given.markdown, ...(given.open ?? []).flatMap((o) => [o.today, o.otherwise])].join('\n'))
  return deps.app.db.withOrg(
    orgId,
    async (tx) => {
      const feature = named(await featuresOf(tx, work, userId), given)
      const { doc } = feature.design
      if (doc) throw new McpToolFailure('invalid_input', `The project has the design "${doc.title}" (${doc.id}) already, so nothing was proposed. Suggest in it what is new or wrong: suggest_spec_change with document "${doc.id}".`)
      const { language } = await projectWritingStandard(tx, work.projectId)
      if (sectionHeadings(given.markdown).some(isUnsettledHeading)) throw new McpToolFailure('invalid_input', `markdown: leave out the section "${unsettledHeading(language)}". It is written from \`open\`.`)
      const { missing, empty } = designPageProblems(given.markdown, await headingsOfDesign(tx, work.projectId, work.isNew))
      const what = [...(missing.length > 0 ? [`these sections are missing: ${quoted(missing)}`] : []), ...(empty.length > 0 ? [`these hold nothing: ${quoted(empty)}`] : [])].join(', and ')
      if (what !== '') throw new McpToolFailure('invalid_input', `markdown: ${what}. Nothing was proposed. A design has all of its sections with these words as second-level headings; where there is nothing to say, one sentence says so. Propose the whole design in one call.`)
      const page = { title: feature.title, address: feature.address }
      const read = (text: string) => withoutFlagKeys(text, feature.flags)
      const unsettled = unsettledMarkdown(openFlagsOf(feature, given.open ?? []).map(({ flag, said }) => ({ question: flag.question, page, number: flag.number, today: read(said.today), otherwise: read(said.otherwise), isNew: work.isNew })), language)
      const began = feature.documentId === null ? feature.proposedAt : ((await readJobs(tx, work.runId, { id: work.jobId }))[0]?.startedAt ?? feature.proposedAt)
      const markdown = [...(unsettled === '' ? [] : [unsettled]), read(given.markdown.trim()), restsOnMarkdown(page, minuteOf(began, language), feature.documentId === null, language)].join('\n\n')
      const { open: _open, parent: _parent, folder: _folder, ...rest } = given
      return { ...rest, summary: read(rest.summary), markdown, title: feature.design.title, name: feature.design.name, scope: 'module' as const }
    },
    { userId, name: 'mcp.feature_design.asked' },
  )
}

/** Refuses the design of a feature that got one meanwhile. In the transaction that keeps the proposal. */
export async function refuseWhenDesigned(tx: OrgTx, work: PageWork, userId: string, name: string): Promise<void> {
  const doc = (await featuresOf(tx, work, userId)).find((f) => f.design.name === name)?.design.doc
  if (doc) throw new McpToolFailure('invalid_input', `The project has the design "${doc.title}" (${doc.id}) already, so nothing was proposed. Suggest in it what is new or wrong: suggest_spec_change with document "${doc.id}".`)
}

/** What the answer is told of a design that was kept: sections without a line of code, and the features that still have none. */
export async function saidOfDesign(tx: OrgTx, work: PageWork, userId: string, made: { name: string | null; markdown: string }): Promise<string> {
  const headings = await headingsOfDesign(tx, work.projectId, work.isNew)
  const left = (await featuresOf(tx, work, userId)).filter((f) => !f.design.doc && f.design.name !== made.name && (f.design.proposed === null || designPageProblems(f.design.proposed.markdown, headings).missing.length > 0))
  return `${withoutLines(made.markdown)}${left.length === 0 ? ' Every feature of this answer has its design now.' : ` Still without a design: ${left.map((f) => `\`${f.design.name}\``).join(', ')}.`}`
}

/** Refuses a suggestion in any other document than the design of one of the features. Answers what makes its text one for people. */
export async function onlyInDesigns(deps: McpToolDeps, orgId: string, userId: string, work: PageWork, documentId: string): Promise<(text: string) => string> {
  const features = await deps.app.db.withOrg(orgId, (tx) => featuresOf(tx, work, userId), { userId, name: 'mcp.feature_design.documents' })
  const found = features.find((f) => f.design.doc?.id === documentId)
  if (found) return (text) => withoutFlagKeys(text, found.flags)
  const docs = features.flatMap((f) => f.design.doc ?? [])
  throw new McpToolFailure('forbidden', `This answer writes the designs of its features and changes no other document. ${docs.length === 0 ? 'None of them has one yet: propose it with propose_document.' : `Suggest in ${docs.map((d) => `"${d.id}"`).join(', ')}.`}`)
}
