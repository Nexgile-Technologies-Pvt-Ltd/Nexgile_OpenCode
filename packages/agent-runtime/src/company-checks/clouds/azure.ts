/**
 * Azure AI Content Safety. Read on 28 December 2026:
 *
 * - https://learn.microsoft.com/en-us/rest/api/contentsafety/text-operations/analyze-text (a severity of 0, 2, 4 or 6 for each category)
 * - https://learn.microsoft.com/en-us/azure/ai-services/content-safety/quickstart-jailbreak (hidden orders)
 * - https://learn.microsoft.com/en-us/azure/ai-services/content-safety/region-availability (10,000 characters in one request)
 */
import type { ContentHarm } from '../../contracts/index.ts'
import { CloudUnclear, type CloudService } from './service.ts'
import { type CloudFinds, nameOf, nothingFound, objectOf, objectsOf } from './finds.ts'
import type { AzureContentSafety } from './servers.ts'

const VERSION = '2024-09-01'
const HARMS: Readonly<Record<string, ContentHarm>> = { Hate: 'hate', SelfHarm: 'self_harm', Sexual: 'sexual', Violence: 'threats' }

export function azureContentSafety({ target: { url }, lists, orders }: Pick<AzureContentSafety, 'target' | 'lists' | 'orders'>): CloudService {
  const address = (what: string) => `${url}/contentsafety/text:${what}?api-version=${VERSION}`
  return {
    longest: 10_000,
    async look(text, place, ask) {
      // a person writes an order to the model, and a document or an answer hides one. What we write to a model ourselves is full of orders
      const isFrom = place === 'input' ? 'person' : place === 'from_outside' ? 'document' : null
      const [said, shields] = await Promise.all([
        ask({ url: address('analyze'), body: { text, outputType: 'FourSeverityLevels', ...(lists.length > 0 && { blocklistNames: lists }) } }),
        orders && isFrom ? ask({ url: address('shieldPrompt'), body: { userPrompt: isFrom === 'person' ? text : '', documents: isFrom === 'person' ? [] : [text] } }) : null,
      ])
      const finds = analyzed(said)
      if (shields !== null && hasAttack(shields)) finds.orders.push('Prompt Shields')
      return finds
    },
  }
}

function analyzed(answer: unknown): CloudFinds {
  const { categoriesAnalysis, blocklistsMatch } = objectOf(answer)
  if (!Array.isArray(categoriesAnalysis)) throw new CloudUnclear('The answer has no "categoriesAnalysis".')
  const finds = nothingFound()
  for (const { category, severity } of objectsOf(categoriesAnalysis)) {
    if (typeof severity !== 'number') throw new CloudUnclear('A category of the answer has no "severity".')
    if (severity <= 0) continue
    const as = nameOf(category)
    const level = severity >= 6 ? 'high' : severity >= 4 ? 'medium' : 'low'
    if (Object.hasOwn(HARMS, as)) finds.harms.push({ harm: HARMS[as]!, level, isBlocked: false, as })
    else finds.others.push(as)
  }
  for (const { blocklistName } of objectsOf(blocklistsMatch)) finds.blocked.push(`a word of the list "${nameOf(blocklistName)}"`)
  return finds
}

function hasAttack(answer: unknown): boolean {
  const { userPromptAnalysis, documentsAnalysis } = objectOf(answer)
  const all = [objectOf(userPromptAnalysis), ...objectsOf(documentsAnalysis)].map(({ attackDetected }) => attackDetected).filter((found) => found !== undefined)
  if (all.length === 0 || !all.every((found) => typeof found === 'boolean')) throw new CloudUnclear('The answer about hidden orders has no "attackDetected".')
  return all.includes(true)
}
