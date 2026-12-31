/** The words for each provider, each way to sign in, each field and each secret. A test holds them beside the settings (`scripts/__tests__/model-provider-page.test.ts`). */
import type { TextKey } from '../i18n/index.ts'
import { type Draft, type FieldName, makerOfDraft, type PartName, type Problem, type Provider, type Way } from './provider.ts'

export interface Words {
  label: TextKey
  hint?: TextKey
}

export const PROVIDER_NAMES: Readonly<Record<Provider, TextKey>> = {
  'azure-openai': 'models.provider.kind.azure', 'google-vertex': 'models.provider.kind.vertex', 'amazon-bedrock': 'models.provider.kind.bedrock', anthropic: 'models.provider.kind.anthropic', 'openai-compatible': 'models.provider.kind.compatible',
  'google-gemini': 'models.provider.kind.gemini',
}

const WAYS: Readonly<Record<Provider, Partial<Record<Way, Words>>>> = {
  'azure-openai': {
    key: { label: 'models.provider.way.key', hint: 'models.provider.way.key.azure.hint' },
    machine: { label: 'models.provider.way.machine.azure', hint: 'models.provider.way.machine.azure.hint' },
    client: { label: 'models.provider.way.client.azure', hint: 'models.provider.way.client.azure.hint' },
  },
  'google-vertex': { client: { label: 'models.provider.way.client.vertex', hint: 'models.provider.way.client.vertex.hint' }, machine: { label: 'models.provider.way.machine.vertex', hint: 'models.provider.way.machine.vertex.hint' } },
  'amazon-bedrock': {
    key: { label: 'models.provider.way.key.bedrock', hint: 'models.provider.way.key.bedrock.hint' },
    client: { label: 'models.provider.way.client.bedrock', hint: 'models.provider.way.client.bedrock.hint' },
    machine: { label: 'models.provider.way.machine.bedrock', hint: 'models.provider.way.machine.bedrock.hint' },
  },
  anthropic: { key: { label: 'models.provider.way.key', hint: 'models.provider.way.key.anthropic.hint' } },
  'openai-compatible': { key: { label: 'models.provider.way.key' }, none: { label: 'models.provider.way.none', hint: 'models.provider.way.none.hint' } },
  'google-gemini': { key: { label: 'models.provider.way.key' } },
}
export const wayWords = (kind: Provider, way: Way): Words => WAYS[kind][way] ?? { label: 'models.provider.way.none' }

const FIELDS: Readonly<Record<FieldName, Words>> = {
  address: { label: 'models.provider.address', hint: 'models.provider.address.private.hint' },
  project: { label: 'models.provider.project', hint: 'models.provider.project.hint' },
  location: { label: 'models.provider.location', hint: 'models.provider.location.hint' },
  region: { label: 'models.provider.region', hint: 'models.provider.region.hint' },
  identity: { label: 'models.provider.identity', hint: 'models.provider.identity.hint' },
  tenant: { label: 'models.provider.tenant', hint: 'models.provider.tenant.hint' },
  clientId: { label: 'models.provider.clientId', hint: 'models.provider.clientId.hint' },
  proof: { label: 'models.provider.proof' },
  isLocked: { label: 'models.provider.isLocked' },
  isTemporary: { label: 'models.provider.isTemporary', hint: 'models.provider.isTemporary.hint' },
  labels: { label: 'models.provider.labels', hint: 'models.provider.labels.hint' },
  api: { label: 'models.provider.api', hint: 'models.provider.api.hint' },
  apiVersion: { label: 'models.provider.apiVersion', hint: 'models.provider.apiVersion.hint' },
  signInAddress: { label: 'models.provider.signInAddress', hint: 'models.provider.signInAddress.hint' },
  audience: { label: 'models.provider.audience', hint: 'models.provider.audience.hint' },
  firstAnswerWithin: { label: 'models.provider.firstAnswerWithin' },
  nextPieceWithin: { label: 'models.provider.nextPieceWithin' },
}
const ADDRESS_HINTS: Partial<Record<Provider, TextKey>> = { 'azure-openai': 'models.provider.address.azure.hint', 'openai-compatible': 'models.provider.address.compatible.hint', anthropic: 'models.provider.address.anthropic.hint' }
type Which = Pick<Draft, 'kind' | 'maker'>
export function fieldWords(draft: Which, name: FieldName): Words {
  if (name !== 'address') return FIELDS[name]
  return { ...FIELDS.address, hint: makerOfDraft(draft) ? 'models.provider.address.maker.hint' : (ADDRESS_HINTS[draft.kind] ?? FIELDS.address.hint!) }
}

const CHOICES: Readonly<Record<string, TextKey>> = { chat: 'models.provider.api.chat', messages: 'models.provider.api.messages', responses: 'models.provider.api.responses', secret: 'models.provider.proof.secret', certificate: 'models.provider.proof.certificate' }
const CHOICES_COMPATIBLE: Readonly<Record<string, TextKey>> = { chat: 'models.provider.api.chat.usual', responses: 'models.provider.api.responses.usual' }
export const choiceWords = ({ kind }: Which, choice: string): TextKey => (kind === 'openai-compatible' ? CHOICES_COMPATIBLE[choice] : undefined) ?? CHOICES[choice]!

export const PARTS: Readonly<Record<PartName, Words>> = {
  key: { label: 'models.provider.part.key' },
  secret: { label: 'models.provider.part.secret', hint: 'models.provider.part.secret.hint' },
  certificate: { label: 'models.provider.part.certificate', hint: 'models.provider.part.certificate.hint' },
  password: { label: 'models.provider.part.password' },
  accessKeyId: { label: 'models.provider.part.accessKeyId' },
  secretAccessKey: { label: 'models.provider.part.secretAccessKey' },
  sessionToken: { label: 'models.provider.part.sessionToken' },
  serviceAccount: { label: 'models.provider.part.serviceAccount', hint: 'models.provider.part.serviceAccount.hint' },
}
export const partWords = (part: string): Words | null => (Object.hasOwn(PARTS, part) ? PARTS[part as PartName] : null)

export const PROBLEMS: Readonly<Record<Problem, TextKey>> = {
  missing: 'connect.problem.missing', address: 'models.provider.problem.address', seconds: 'models.provider.problem.seconds', region: 'models.provider.problem.region', location: 'models.provider.problem.location', project: 'models.provider.problem.project', word: 'models.provider.problem.word', labels: 'models.provider.problem.labels',
}
