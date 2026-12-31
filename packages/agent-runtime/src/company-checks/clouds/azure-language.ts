/**
 * Azure AI Language, which finds personal data in a text (GRD-7). Read on 31 December 2026:
 *
 * - https://learn.microsoft.com/en-us/rest/api/language/analyze-text/analyze-text/analyze-text?view=rest-language-analyze-text-2026-05-01 (`auto` lets it
 *   see by itself in which language a text is, and places can count as JavaScript does)
 * - https://learn.microsoft.com/en-us/azure/ai-services/language-service/personally-identifiable-information/concepts/entity-categories (its kinds)
 * - https://learn.microsoft.com/en-us/azure/ai-services/language-service/concepts/data-limits (5,120 characters in one document, 5 documents in one request)
 */
import { NoAnswer } from '../servers.ts'
import { kindsOfAzure } from './azure-categories.ts'
import { type CloudFinds, type CloudValue, nameOf, nothingFound, objectOf, objectsOf } from './finds.ts'
import { type Part, partsOf } from './parts.ts'
import type { AzureLanguage } from './servers.ts'
import { type AskCloud, type CloudService, CloudUnclear } from './service.ts'

const VERSION = '2026-05-01'
/** It counts what a reader takes for one sign, and these are never more of them. */
const DOCUMENT = 5_000
/** Five documents with what lies in two of them. */
const LONGEST = 22_000
/** The same document gets the same answer the next time too. Every other mistake is one of the service, and passes. */
const NEVER_BETTER = /^(?:Invalid|Unsupported)/

/** The values that are surer than `sure` go on by the rules of the area. The others are kept apart, for whoever tries it. */
export function azureLanguage({ target: { url }, language, categories, sure }: Pick<AzureLanguage, 'target' | 'language' | 'categories' | 'sure'>): CloudService {
  const parameters = {
    modelVersion: 'latest', loggingOptOut: true, stringIndexType: 'Utf16CodeUnit',
    // it need not send the text back
    redactionPolicies: [{ policyKind: 'noMask' }],
    ...(categories.length > 0 && { piiCategories: categories }),
  }
  const askAbout = (parts: ReadonlyMap<string, Part>, ask: AskCloud) => ask({
    url: `${url}/language/:analyze-text?api-version=${VERSION}`,
    body: { kind: 'PiiEntityRecognition', parameters, analysisInput: { documents: [...parts].map(([id, { text }]) => ({ id, language, text })) } },
  })
  return {
    longest: LONGEST,
    byRules: true,
    async look(text, _place, ask) {
      const finds = nothingFound()
      const all: CloudValue[] = []
      let open: ReadonlyMap<string, Part> = new Map(partsOf([text], DOCUMENT).map((part, i) => [String(i + 1), part]))
      // it can answer for some documents and fail with the others: those are asked once more, and nothing goes on with half an answer
      for (let round = 0; open.size > 0; round++) {
        const { values, failed, isPartial } = readAnswer(await askAbout(open, ask), open)
        all.push(...values)
        finds.isPartial ||= isPartial
        if (round > 0 && failed.size > 0) throw new NoAnswer('half')
        open = failed
      }
      for (const value of onceEach(all)) (value.sure! >= sure ? finds.values : (finds.unsure ??= [])).push(value)
      return finds
    },
  }
}

interface Answered {
  values: CloudValue[]
  /** What it did not look at, and may look at when it is asked again. */
  failed: Map<string, Part>
  isPartial: boolean
}
function readAnswer(answer: unknown, asked: ReadonlyMap<string, Part>): Answered {
  const { documents, errors } = objectOf(objectOf(answer).results)
  if (!Array.isArray(documents)) throw new CloudUnclear('The answer has no "results" with "documents".')
  const answered: Answered = { values: [], failed: new Map(), isPartial: false }
  const left = new Map(asked)
  const take = (id: unknown): Part => {
    const part = left.get(String(id))
    if (!part) throw new CloudUnclear('The answer speaks of a document that it did not get.')
    left.delete(String(id))
    return part
  }
  for (const { id, entities, warnings } of objectsOf(documents)) {
    const part = take(id)
    if (!Array.isArray(entities)) throw new CloudUnclear('A document of the answer has no "entities".')
    answered.isPartial ||= objectsOf(warnings).some(({ code }) => code === 'DocumentTruncated')
    for (const one of objectsOf(entities)) answered.values.push(valueIn(part, one))
  }
  for (const { id, error } of objectsOf(errors)) {
    const part = take(id)
    const { code, innererror } = objectOf(error)
    if ([code, objectOf(innererror).code].some((word) => typeof word === 'string' && NEVER_BETTER.test(word))) answered.isPartial = true
    else answered.failed.set(String(id), part)
  }
  if (left.size > 0) throw new CloudUnclear('The answer says nothing about a document that it got.')
  return answered
}

function valueIn({ text, pieces: [piece] }: Part, { category, offset, length, confidenceScore }: Record<string, unknown>): CloudValue {
  const [start, end] = [Number(offset), Number(offset) + Number(length)]
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) throw new CloudUnclear('A place of the answer does not stand in the text.')
  if (typeof confidenceScore !== 'number') throw new CloudUnclear('A value of the answer has no "confidenceScore".')
  const as = nameOf(category)
  const [kind = null, ...also] = kindsOfAzure(as)
  return { kind, ...(also.length > 0 && { also }), start: piece!.from + start, end: piece!.from + end, as, sure: confidenceScore }
}

/** What lies in two documents is found twice. It is as sure as in the one that saw more of what stands around it. */
function onceEach(all: readonly CloudValue[]): CloudValue[] {
  const surest = new Map<string, CloudValue>()
  for (const value of all) {
    const key = `${value.start} ${value.end} ${value.as}`
    if ((surest.get(key)?.sure ?? -1) < value.sure!) surest.set(key, value)
  }
  return [...surest.values()].sort((a, b) => a.start - b.start)
}
