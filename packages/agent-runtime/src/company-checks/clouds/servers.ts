/** The services of clouds that check content, as the settings file names them (SAF-6). */
import type { AzureAccess, KeyPlace, SecretPlace } from '../../secrets/index.ts'
import type { CheckTarget, Server } from '../servers.ts'

/** Where a key lies. It is never stored in the Runtime, since it belongs to no area alone. */
export type OuterPlace = Exclude<SecretPlace, 'stored'>

/** https://learn.microsoft.com/en-us/rest/api/contentsafety/text-operations/analyze-text */
export interface AzureContentSafety extends Server {
  kind: 'azure-content-safety'
  access: AzureAccess | { key: OuterPlace }
  signInAddress: string
  audience: string
  /** The lists of words of the resource that count too. */
  lists: readonly string[]
  /** Whether Prompt Shields looks for hidden orders. */
  orders: boolean
}
/** https://learn.microsoft.com/en-us/azure/ai-services/language-service/personally-identifiable-information/overview */
export interface AzureLanguage extends Server {
  kind: 'azure-ai-language'
  access: AzureAccess | { key: OuterPlace }
  signInAddress: string
  audience: string
  /** Of the texts, such as `de`. `auto`: it sees for each text by itself. */
  language: string
  /** The kinds that it looks for, in its own words. Empty: those that it looks for when nobody names one. */
  categories: readonly string[]
  /** So sure it has to be, from 0 to 1. */
  sure: number
  /** Where the resource is, for people. */
  region?: string
}
/** https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ApplyGuardrail.html */
export interface BedrockGuardrail extends Server {
  kind: 'bedrock-guardrail'
  region: string
  guardrail: string
  version: string
  access: 'machine' | { accessKeyId: OuterPlace; secretAccessKey: OuterPlace; sessionToken?: OuterPlace }
}
/** https://docs.cloud.google.com/model-armor/sanitize-prompts-responses */
export interface ModelArmor extends Server {
  kind: 'model-armor'
  project: string
  location: string
  template: string
  access: 'machine' | { serviceAccount: OuterPlace }
}
/** https://docs.nvidia.com/nemo/guardrails/reference/guardrails-api-server/checks/check-content.md */
export interface NemoGuardrails extends Server {
  kind: 'nemo-guardrails'
  config: string
  model: string
  access: 'none' | { key: OuterPlace }
}
export type CloudServer = AzureContentSafety | AzureLanguage | BedrockGuardrail | ModelArmor | NemoGuardrails

export const CLOUD_KINDS = ['azure-content-safety', 'azure-ai-language', 'bedrock-guardrail', 'model-armor', 'nemo-guardrails'] as const satisfies ReadonlyArray<CloudServer['kind']>
export type CloudKind = (typeof CLOUD_KINDS)[number]
export const isCloudKind = (kind: string): kind is CloudKind => (CLOUD_KINDS as readonly string[]).includes(kind)
export const isCloud = <S extends { kind: string }>(server: S): server is Extract<S, { kind: CloudKind }> => isCloudKind(server.kind)

export type { AzureAccess, CheckTarget, KeyPlace }
