/**
 * A text that somebody tries with the content rules in Studio (SAF-2, docs/agents/content-rules.md#try-the-rules), for what only this network can
 * look for: with the servers of the company, and with the model of the area for subjects.
 *
 * The text is locked for this Runtime, and the answer for the request that waits for it. **Nothing of it is written down**: no row, no file, and in
 * the log stand only the order, the place, how long the text is and how much was found.
 */
import { type AreaChecks, joinChecks } from '@nexgile/agent-runtime/company-checks'
import type { ContentChecksOptions, OutsideCheck, TopicsInSearch } from '@nexgile/agent-runtime/content-checks'
import { type ContentPolicy, rulesForText, tryText } from '@nexgile/agent-runtime/content-checks/alone'
import { checksOfRules } from '@nexgile/agent-runtime/organization-rules'
import type { ModelClient } from '@nexgile/agent-runtime/contracts'
import { OrderFailed, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { sum } from '@nexgile/agent-runtime/models'
import { readKnownRules, type TriedGap, type TriedText } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { PackageContentRulesSchema } from '@nexgile/agent-spec/schema'
import { lockText, openText, type StudioLinkTriedText, TextToTry } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { LabelsOfAgents } from './model-labels.ts'
import type { Settings } from './settings.ts'
import { sentencesOf } from './studio-sentences.ts'
import { topicsThere } from './studio-topics.ts'

export interface StudioTextOptions {
  settings: Pick<Settings, 'checks' | 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of' | 'ownOf'>
  meanings: ContentChecksOptions['meanings'] & {}
  /** The model that looks for subjects. */
  topics: OutsideCheck
  /** Says to which topics of an agent a text belongs where the area has no model that judges. */
  byMeaning: Pick<TopicsInSearch, 'has' | 'judge'>
  /** The servers of the company, asked as these rules say. */
  outsideWith(checks: AreaChecks): readonly OutsideCheck[]
  /** For the sentences of the text, when somebody has said what the agent has read. */
  models: Pick<ModelClient, 'call'>
  labelsOf: LabelsOfAgents
  log: Log
}

/** The rules about topics and sense hold only in an area with this part, and an area without it says so. */
const withoutFit = (policy: ContentPolicy): { policy: ContentPolicy; gaps: TriedGap[] } => ({
  policy: { ...policy, onlyTopics: [], sense: null },
  gaps: [...(policy.onlyTopics.length > 0 ? ['content.onlyTopics'] : []), ...(policy.sense ? ['content.sense'] : [])].map((name): TriedGap => ({ gap: 'rule', name, why: 'no_part' })),
})

export function createStudioText({ settings, areaSettings, meanings, topics, byMeaning, outsideWith, models, labelsOf, log }: StudioTextOptions): OrderRunner<'text'> {
  return async ({ order: { id, area, key, text: locked }, textKeys, stopped, closing, leaving }) => {
    const over = AbortSignal.any([stopped, closing, leaving])
    const mine = await textKeys()
    const read = TextToTry.safeParse(await openText({ mine, other: key, way: 'to-runtime', order: id }, locked))
    if (!read.success) throw new OrderFailed('not_understood', 'This Runtime cannot open the text: it was locked for another one, or by a newer Studio.')
    const { text, place, organization: written, ofPackage: added, read: haveRead = '', before = [] } = read.data
    const ofPackage = PackageContentRulesSchema.nullable().safeParse(added)
    if (!ofPackage.success) throw new OrderFailed('not_understood', `This Runtime cannot read the rules of the project: ${ofPackage.error.issues[0]!.message}`)

    // a version of Studio that somebody tries stands in the place of the one that holds here, so that what it would allow is seen too
    const known = written && readKnownRules(written)
    const ofVersion = known && checksOfRules(known.rules, settings.checks)
    const joined = rulesForText({ organization: known?.rules ?? null, ofPackage: ofPackage.data, area: known ? areaSettings.ownOf(area, 'content') : areaSettings.of(area, 'content') })
    const { policy, gaps: ofFit } = hasFeature(settings, area, 'organization_rules') ? { policy: joined, gaps: [] } : withoutFit(joined)
    const checks = ofVersion ? joinChecks(ofVersion.checks, areaSettings.ownOf(area, 'checks')) : areaSettings.of(area, 'checks')
    const gaps: TriedGap[] = [
      ...(known?.notKnown ?? []).map((name): TriedGap => ({ gap: 'rule', name, why: 'not_known' })),
      ...ofFit,
      ...(ofVersion?.notHeld ?? []).map(({ what, why }): TriedGap => ({ gap: 'server', name: what.slice('checks.'.length), why })),
    ]
    const outside = [topics, ...outsideWith(checks)]
    /** Of the models that compare the sentences and that sort by topics. It is in no run and in no budget, so the log says it. */
    const costs: string[] = []
    const look = async () => {
      const hasModel = (role: string) => Object.hasOwn(areaSettings.of(area, 'models'), role)
      const [labels, onCost] = [() => labelsOf(area), (usd: string) => void costs.push(usd)]
      const sorts = topicsThere({ areaId: area, policy, content: { meanings, outside }, hasJudge: hasModel(JUDGE_ROLE), byMeaning, labels, models, onCost })
      const tried = await tryText({ text, place }, { policy, meanings, outside, gaps, before, topics: sorts, areaId: area, signal: over })
      if (haveRead.trim() === '') return tried
      const sentences = await sentencesOf({ text, read: haveRead }, {
        areaId: area, policy, content: { meanings, outside }, hasPart: hasFeature(settings, area, 'answer_sources'), hasModel, labels, models, onCost, signal: over,
      })
      return { ...tried, sentences }
    }
    const tried: TriedText = await look().catch((error: unknown) => {
      if (over.aborted) throw new OrderLeft('Nobody waits for it any more, or this program ends.')
      throw error
    })
    log.info('studio_text_tried', { order: id, area, place, chars: text.length, found: tried.found.length + tried.more, gaps: tried.gaps.length, ms: tried.tookMs, ...(tried.fit && { agent: tried.fit.agent, by: tried.fit.topics?.by, costUsd: sum(costs) }), ...(tried.sentences && { sentences: tried.sentences.claims, held: tried.sentences.held, without: tried.sentences.without, costUsd: sum(costs) }) })
    return { locked: await lockText({ mine, other: key, way: 'to-studio', order: id }, tried) } satisfies StudioLinkTriedText
  }
}
