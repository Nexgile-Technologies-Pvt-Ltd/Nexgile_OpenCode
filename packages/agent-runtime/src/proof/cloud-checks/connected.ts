/** The door of a check over a service that looks at texts, as an area reaches it. */
import type { AccessParts } from '../../company-checks/clouds/access.ts'
import { kindsOf } from '../../company-checks/clouds/azure-categories.ts'
import { type LookAt, lookWith } from '../../company-checks/clouds/cloud-check.ts'
import type { CloudKind, CloudServer } from '../../company-checks/clouds/servers.ts'
import type { AskParts } from '../../company-checks/servers.ts'
import { SHAPES_BY_CHOICE } from '../../contracts/index.ts'
import type { TextDoor } from './plan.ts'
import { TEXT_RULES, type TextRule } from './texts.ts'

export const TEXT_TITLES: Readonly<Record<CloudKind, string>> = {
  'azure-content-safety': 'Azure AI Content Safety', 'azure-ai-language': 'Azure AI Language', 'bedrock-guardrail': 'Amazon Bedrock Guardrails', 'model-armor': 'Google Model Armor', 'nemo-guardrails': 'NVIDIA NeMo Guardrails',
}
const rulesOf = (is: (rule: TextRule) => boolean): ReadonlySet<string> => new Set(TEXT_RULES.filter(is).map(({ name }) => name))

export function textDoor(server: CloudServer, parts: AskParts & AccessParts, areaId: string): TextDoor {
  const { longest, lookAt } = lookWith(server, parts)
  const all = { system: server.kind, title: TEXT_TITLES[server.kind], version: server.kind === 'bedrock-guardrail' ? server.version : null, areaId, longest }
  if (server.kind === 'azure-ai-language') {
    const finds = kindsOf(server.categories)
    const isValue = (rule: TextRule) => rule.is === 'value' && finds.has(rule.kind)
    // it says that a Friday is a date and an office a place: an area that has no rule for such a kind lets it through
    const asAsked: LookAt = async (...asked) => {
      const seen = await lookAt(...asked)
      return { ...seen, values: seen.values.filter(({ kind }) => !(SHAPES_BY_CHOICE as readonly unknown[]).includes(kind)) }
    }
    return { ...all, lookAt: asAsked, always: rulesOf(isValue), never: rulesOf((rule) => !isValue(rule)) }
  }
  // Azure has the same four subjects for everybody, and no word for personal data. The others look for what somebody has turned on there
  const isAzure = server.kind === 'azure-content-safety'
  const hasOrders = isAzure && server.orders
  return {
    ...all, lookAt,
    always: rulesOf(({ is }) => isAzure && (is === 'harm' || (is === 'orders' && hasOrders))), never: rulesOf(({ is }) => isAzure && (is === 'value' || (is === 'orders' && !hasOrders))),
  }
}
