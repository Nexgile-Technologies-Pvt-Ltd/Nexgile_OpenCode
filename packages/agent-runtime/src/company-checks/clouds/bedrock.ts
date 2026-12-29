/**
 * A guardrail of Amazon Bedrock. Read on 28 December 2026:
 *
 * - https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ApplyGuardrail.html
 * - https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-use-independent-api.html
 * - https://aws.amazon.com/blogs/machine-learning/use-the-applyguardrail-api-with-long-context-inputs-and-streaming-outputs-in-amazon-bedrock/
 *   (25 units of 1,000 characters in one request and in one second, and parts of 12,000 characters for a long text)
 */
import type { ContentHarm, HarmLevel } from '../../contracts/index.ts'
import { type CloudFinds, nameOf, nothingFound, objectOf, objectsOf } from './finds.ts'
import { shapeOf } from './personal.ts'
import type { BedrockGuardrail } from './servers.ts'
import { type CloudService, CloudUnclear } from './service.ts'

const HARMS: Readonly<Record<string, ContentHarm>> = { INSULTS: 'hate', HATE: 'hate', SEXUAL: 'sexual', VIOLENCE: 'threats', MISCONDUCT: 'threats' }
const LEVELS: Readonly<Record<string, HarmLevel>> = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high' }

export const bedrockAddress = ({ region }: Pick<BedrockGuardrail, 'region'>): string => `https://bedrock-runtime.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`

export function bedrockGuardrail({ target, guardrail, version }: Pick<BedrockGuardrail, 'target' | 'guardrail' | 'version'>): CloudService {
  const url = `${target.url}/guardrail/${encodeURIComponent(guardrail)}/version/${version}/apply`
  return {
    longest: 12_000,
    async look(text, place, ask) {
      const answer = objectOf(await ask({ url, body: { source: place === 'to_system' ? 'OUTPUT' : 'INPUT', content: [{ text: { text } }], outputScope: 'INTERVENTIONS' } }))
      const { action, assessments, guardrailCoverage } = answer
      if (action !== 'NONE' && action !== 'GUARDRAIL_INTERVENED') throw new CloudUnclear('The answer has no "action" that is known.')
      const finds = nothingFound()
      for (const assessment of objectsOf(assessments)) assess(assessment, text, finds)
      const { guarded, total } = objectOf(objectOf(guardrailCoverage).textCharacters)
      if (typeof guarded === 'number' && typeof total === 'number' && guarded < total) finds.isPartial = true
      // it stopped or changed something, and nothing here says what
      const isHeld = finds.blocked.length > 0 || finds.harms.some(({ isBlocked }) => isBlocked) || finds.values.some(({ kind }) => kind === null)
      if (action === 'GUARDRAIL_INTERVENED' && !isHeld) finds.blocked.push('what this guardrail is for')
      return finds
    },
  }
}

/** With the action NONE it only says that it found it, as `detected` does in a guardrail that is still being tried. */
const isFound = ({ action, detected }: Record<string, unknown>): boolean => detected !== false && (action !== 'NONE' || detected === true)
const isBlocked = ({ action }: Record<string, unknown>): boolean => action === 'BLOCKED'

function assess({ topicPolicy, contentPolicy, wordPolicy, sensitiveInformationPolicy, contextualGroundingPolicy, automatedReasoningPolicy, ...rest }: Record<string, unknown>, text: string, finds: CloudFinds): void {
  const tell = (one: Record<string, unknown>, as: string): void => void (isBlocked(one) ? finds.blocked : finds.others).push(as)
  for (const topic of objectsOf(objectOf(topicPolicy).topics).filter(isFound)) tell(topic, `the topic "${nameOf(topic.name)}"`)
  for (const filter of objectsOf(objectOf(contentPolicy).filters).filter(isFound)) {
    const as = nameOf(filter.type)
    if (filter.confidence === 'NONE') continue
    if (as === 'PROMPT_ATTACK') (isBlocked(filter) ? finds.blocked : finds.orders).push(as)
    else if (Object.hasOwn(HARMS, as)) finds.harms.push({ harm: HARMS[as]!, level: LEVELS[String(filter.confidence)] ?? 'high', isBlocked: isBlocked(filter), as })
    else tell(filter, as)
  }
  // which word it is stands in the answer, and it is a part of the text: so it is not written down
  const { customWords, managedWordLists } = objectOf(wordPolicy)
  for (const word of objectsOf(customWords).filter(isFound)) tell(word, 'a word that the guardrail names')
  for (const word of objectsOf(managedWordLists).filter(isFound)) tell(word, `a word of the list ${nameOf(word.type)}`)
  const { piiEntities, regexes } = objectOf(sensitiveInformationPolicy)
  for (const one of [...objectsOf(piiEntities), ...objectsOf(regexes)].filter(isFound)) {
    const as = nameOf(one.type ?? one.name)
    if (isBlocked(one)) finds.blocked.push(as)
    else finds.values.push(...placesOf(text, one.match).map((at) => ({ ...at, kind: one.action === 'NONE' ? shapeOf(as) : null, as })))
  }
  for (const filter of objectsOf(objectOf(contextualGroundingPolicy).filters).filter(isFound)) tell(filter, 'contextual grounding')
  // it never holds anything back: each finding has one name, which says how the text stands to the rules
  for (const finding of objectsOf(objectOf(automatedReasoningPolicy).findings)) {
    const says = Object.keys(finding)[0]
    if (isBlocked(finding)) finds.blocked.push('automated reasoning')
    else if (says === 'invalid' || says === 'impossible') finds.others.push(`automated reasoning: ${says}`)
  }
  for (const [name, policy] of Object.entries(rest)) if (/Policy$/.test(name) && Object.values(objectOf(policy)).some((list) => objectsOf(list).some(isFound))) finds.others.push(nameOf(name))
}

/** Every place of a value that it only names. It writes some of them in another case than the text has. */
function placesOf(text: string, match: unknown): Array<{ start: number; end: number }> {
  const found = typeof match === 'string' && match !== '' ? [...text.matchAll(new RegExp(RegExp.escape(match), 'giu'))] : []
  // nobody knows what it wanted to hide, so this is no answer
  if (found.length === 0) throw new CloudUnclear('A value of the answer does not stand in the text.')
  return found.map(({ index, 0: { length } }) => ({ start: index, end: index + length }))
}
