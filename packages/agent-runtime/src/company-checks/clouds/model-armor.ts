/**
 * Google Model Armor. Read on 28 December 2026:
 *
 * - https://docs.cloud.google.com/model-armor/sanitize-prompts-responses
 * - https://docs.cloud.google.com/model-armor/reference/rest/v1/SanitizationResult
 * - https://docs.cloud.google.com/model-armor/reference/rest/v1/MultiLanguageDetectionMetadata (read on 29 December 2026: without it, a template
 *   that says nothing about languages reads every text as English)
 * - https://docs.cloud.google.com/model-armor/quotas (65,536 tokens for most filters; what is longer, a filter leaves out and says so)
 */
import type { ContentHarm, HarmLevel } from '../../contracts/index.ts'
import { type CloudFinds, nameOf, nothingFound, objectOf, objectsOf } from './finds.ts'
import { hiddenIn } from './hidden-in.ts'
import { shapeOf } from './personal.ts'
import type { ModelArmor } from './servers.ts'
import { type CloudService, CloudUnclear } from './service.ts'

const HARMS: Readonly<Record<string, ContentHarm>> = { hate_speech: 'hate', harassment: 'hate', sexually_explicit: 'sexual', dangerous: 'threats' }
const LEVELS: Readonly<Record<string, HarmLevel>> = { LOW_AND_ABOVE: 'low', MEDIUM_AND_ABOVE: 'medium', HIGH: 'high' }
const MATCH = 'MATCH_FOUND'

export const modelArmorAddress = ({ location }: Pick<ModelArmor, 'location'>): string => `https://modelarmor.${location}.rep.googleapis.com`

export function modelArmor({ target, project, location, template }: Pick<ModelArmor, 'target' | 'project' | 'location' | 'template'>): CloudService {
  const url = `${target.url}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}/templates/${encodeURIComponent(template)}`
  return {
    // a sign of some languages is a token of its own
    longest: 60_000,
    async look(text, place, ask) {
      const [what, field] = place === 'to_system' ? ['sanitizeModelResponse', 'modelResponseData'] : ['sanitizeUserPrompt', 'userPromptData']
      const answer = await ask({ url: `${url}:${what}`, body: { [field]: { text }, multiLanguageDetectionMetadata: { enableMultiLanguageDetection: true } } })
      const { filterMatchState, filterResults, invocationResult } = objectOf(objectOf(answer).sanitizationResult)
      if (filterMatchState !== MATCH && filterMatchState !== 'NO_MATCH_FOUND') throw new CloudUnclear('The answer has no "filterMatchState" that is known.')
      const finds = nothingFound()
      finds.isPartial = invocationResult !== undefined && invocationResult !== 'SUCCESS'
      for (const [name, result] of Object.entries(objectOf(filterResults))) readFilter(name, objectOf(Object.values(objectOf(result))[0]), text, finds)
      const isSaid = finds.harms.length + finds.values.length + finds.orders.length + finds.blocked.length + finds.others.length > 0
      if (filterMatchState === MATCH && !isSaid) finds.others.push('something that it does not name')
      return finds
    },
  }
}

function readFilter(name: string, result: Record<string, unknown>, text: string, finds: CloudFinds): void {
  if (name === 'sdp') return readPersonal(result, text, finds)
  if (result.executionState === 'EXECUTION_SKIPPED') finds.isPartial = true
  if (name === 'rai') {
    for (const [type, one] of Object.entries(objectOf(result.raiFilterTypeResults))) {
      const { matchState, confidenceLevel } = objectOf(one)
      if (matchState !== MATCH) continue
      const as = nameOf(type)
      if (Object.hasOwn(HARMS, as)) finds.harms.push({ harm: HARMS[as]!, level: LEVELS[String(confidenceLevel)] ?? 'high', isBlocked: false, as })
      else finds.others.push(as)
    }
    return
  }
  if (result.matchState !== MATCH) return
  if (name === 'pi_and_jailbreak') finds.orders.push(name)
  // pictures of violence against children: nobody has to decide about that
  else if (name === 'csam') finds.blocked.push(name)
  else finds.others.push(nameOf(name))
}

function readPersonal(sdp: Record<string, unknown>, text: string, finds: CloudFinds): void {
  // a template either says where something stands, or gives the text back without it
  const { executionState, matchState, findings, findingsTruncated, data, infoTypes } = objectOf(Object.values(sdp)[0])
  if (executionState === 'EXECUTION_SKIPPED') finds.isPartial = true
  if (matchState !== MATCH) return
  const changed = objectOf(data).text
  if (typeof changed === 'string') {
    const as = Array.isArray(infoTypes) && infoTypes.length > 0 ? infoTypes.map((one) => nameOf(one)).slice(0, 5).join(', ') : 'personal data'
    finds.values.push(...hiddenIn(text, changed).map((at) => ({ ...at, kind: null, as })))
    return
  }
  // it stops counting at some point, and nobody knows what comes behind it
  if (findingsTruncated === true) finds.isPartial = true
  const places = new CodePoints(text)
  for (const { infoType, location } of objectsOf(findings)) {
    const as = nameOf(infoType)
    const { start = 0, end } = objectOf(objectOf(location).codepointRange)
    const [first, last] = [places.indexOf(Number(start)), places.indexOf(Number(end))]
    if (first === null || last === null || first >= last) throw new CloudUnclear('A place of the answer does not stand in the text.')
    finds.values.push({ kind: shapeOf(as), start: first, end: last, as })
  }
}

/** Its places count whole characters, and JavaScript counts an emoji as two. */
class CodePoints {
  private readonly starts: Uint32Array | null

  constructor(private readonly text: string) {
    this.starts = /[\uD800-\uDBFF]/.test(text) ? Uint32Array.from(startsOf(text)) : null
  }

  indexOf(point: number): number | null {
    const most = this.starts ? this.starts.length - 1 : this.text.length
    if (!Number.isInteger(point) || point < 0 || point > most) return null
    return this.starts ? this.starts[point]! : point
  }
}
function* startsOf(text: string): Generator<number> {
  let at = 0
  for (const character of text) {
    yield at
    at += character.length
  }
  yield at
}
