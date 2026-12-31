/** The door of a check over a service that looks at texts, as an area reaches it. */
import type { AccessParts } from '../../company-checks/clouds/access.ts'
import { lookWith } from '../../company-checks/clouds/cloud-check.ts'
import type { CloudKind, CloudServer } from '../../company-checks/clouds/servers.ts'
import type { AskParts } from '../../company-checks/servers.ts'
import type { TextDoor } from './plan.ts'
import { TEXT_RULES, type TextRule } from './texts.ts'

export const TEXT_TITLES: Readonly<Record<CloudKind, string>> = {
  'azure-content-safety': 'Azure AI Content Safety', 'bedrock-guardrail': 'Amazon Bedrock Guardrails', 'model-armor': 'Google Model Armor', 'nemo-guardrails': 'NVIDIA NeMo Guardrails',
}
const rulesOf = (is: (rule: TextRule) => boolean): ReadonlySet<string> => new Set(TEXT_RULES.filter(is).map(({ name }) => name))

export function textDoor(server: CloudServer, parts: AskParts & AccessParts, areaId: string): TextDoor {
  const { longest, lookAt } = lookWith(server, parts)
  // Azure has the same four subjects for everybody, and no word for personal data. The others look for what somebody has turned on there
  const isAzure = server.kind === 'azure-content-safety'
  const hasOrders = isAzure && server.orders
  return {
    system: server.kind, title: TEXT_TITLES[server.kind], version: server.kind === 'bedrock-guardrail' ? server.version : null, areaId, longest, lookAt,
    always: rulesOf(({ is }) => isAzure && (is === 'harm' || (is === 'orders' && hasOrders))), never: rulesOf(({ is }) => isAzure && (is === 'value' || (is === 'orders' && !hasOrders))),
  }
}
