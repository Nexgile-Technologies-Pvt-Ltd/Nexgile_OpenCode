/**
 * The memory services that this Runtime can talk to. A new one: a class of its own for `MemoryService`, a line here, and a made-up service that passes
 * `__tests__/both.integration.ts`. docs/agents/memory.md, "How another service is made".
 */
import type { Fetch } from '../../http/index.ts'
import { agentCore } from './agentcore.ts'
import { azureFoundry } from './azure-foundry.ts'
import type { ServiceIdentities, SignInWay } from './identities.ts'
import { mem0 } from './mem0.ts'
import type { MemoryService } from './service.ts'
import type { MemoryServiceSettings } from './settings.ts'
import type { TalkService } from './talks.ts'
import type { VertexOptions } from './vertex-api.ts'
import { vertexMemoryBank } from './vertex-memory-bank.ts'
import { vertexSessions } from './vertex-sessions.ts'

/** What an administrator says about the place in the service, beside its address. */
export interface ServiceField {
  name: 'region' | 'memory' | 'store' | 'project' | 'engine' | 'tenant' | 'client'
  form: RegExp
  /** What is wrong with one that has another form. */
  message: string
  example: string
  /** Those that the vendor names today. Another one is taken too: they become more. */
  choices?: readonly string[]
  /** It is asked for with these ways of signing in alone. Without it: always. */
  onlyWith?: readonly SignInWay[]
  /** With these ways, nobody has to say it. */
  optionalWith?: readonly SignInWay[]
}

/**
 * What the page "Memory" promises, and who keeps it: `there` the service, `here` the Runtime, because the service does not. All services change,
 * delete and list an entry, or they do not pass the trial, and none of them asks a person before it keeps something or knows of a legal case.
 */
export interface ServicePromises {
  /** Whose memory it is: the service can hold the entries of each person apart. */
  owner: 'there' | 'here'
  /** Forgets each entry by itself when its time is over. */
  ends: 'there' | 'here'
  /** Finds in the whole area what a question is about. If not, this database does. */
  area: 'there' | 'here'
  /** After so many seconds a new entry is found. Null: at once. */
  foundAfter: number | null
  /** What the service calls the part that would write facts of its own out of a talk. The Runtime leaves it off. */
  ownFacts: string
}

export interface MemoryServiceKind {
  title: string
  /** The company behind it. */
  vendor: string
  /** Its public address. Null: it is made out of the fields, or everybody has another one. An installation of its own or a private line can have another one, too. */
  address: string | null
  /** How an address looks. */
  addressExample: string
  /** Everybody has another address, so an administrator writes it. */
  needsAddress?: boolean
  fields: readonly ServiceField[]
  /** The ways to sign in, the usual one first. */
  signIn: readonly SignInWay[]
  /** Where people find the key. */
  keyAt: string
  /** How the key looks, when it is more than one word. */
  keyForm?: 'aws' | 'service_account'
  promises: ServicePromises
  /** The address of these settings. */
  addressOf(settings: MemoryServiceSettings): string
  open(options: OpenOptions): MemoryService
  /** It can keep the conversations of an area too, where an administrator wants that. */
  talks?: { title: string; open(options: OpenOptions): TalkService }
}
interface OpenOptions {
  settings: MemoryServiceSettings
  key(): Promise<string>
  fetch: Fetch
  identities: ServiceIdentities
}

const ofMem0 = ({ address }: MemoryServiceSettings): string => address ?? 'https://api.mem0.ai'
const ofAgentCore = ({ address, place = {} }: MemoryServiceSettings): string => address ?? `https://bedrock-agentcore.${place.region}.amazonaws.com${place.region?.startsWith('cn-') ? '.cn' : ''}`
const ofVertex = ({ address, place = {} }: MemoryServiceSettings): string => address ?? `https://${place.region}-aiplatform.googleapis.com`

/** Memory Bank and Sessions belong to the same instance of Agent Engine. */
const engineIn = ({ settings, key, fetch, identities }: OpenOptions): VertexOptions => ({
  address: ofVertex(settings), project: settings.place!.project!, region: settings.place!.region!, engine: settings.place!.engine!, fetch,
  signIn: identities.ofGoogle({ key: settings.signIn === 'key' ? key : null }),
})

export const MEMORY_SERVICES = {
  mem0: {
    title: 'Mem0', vendor: 'Mem0', address: 'https://api.mem0.ai', addressExample: 'https://api.mem0.ai', fields: [], signIn: ['key'], keyAt: 'https://app.mem0.ai/dashboard/api-keys',
    promises: { owner: 'there', ends: 'there', area: 'there', foundAfter: null, ownFacts: 'infer' },
    addressOf: ofMem0,
    open: ({ settings, key, fetch }) => mem0({ address: ofMem0(settings), key, fetch }),
  },
  agentcore: {
    title: 'Bedrock AgentCore', vendor: 'Amazon', address: null, addressExample: 'https://bedrock-agentcore.eu-central-1.amazonaws.com',
    fields: [
      // https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html on 30 December 2026
      { name: 'region', form: /^[a-z]{2}(-[a-z]+)+-\d$/, message: 'use the name of an AWS region, such as eu-central-1', example: 'eu-central-1', choices: ['eu-central-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1', 'us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1', 'sa-east-1', 'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2', 'us-gov-west-1'] },
      { name: 'memory', form: /^(arn:(aws|aws-cn|aws-us-gov):bedrock-agentcore:[a-z0-9-]+:[0-9]{12}:memory\/)?[a-zA-Z][a-zA-Z0-9_-]{0,99}-[a-zA-Z0-9]{10}$/, message: 'use the id of the memory, such as agents-Ab12Cd34Ef, or its ARN', example: 'agents-Ab12Cd34Ef' },
    ],
    signIn: ['machine', 'key'], keyAt: 'https://console.aws.amazon.com/iam/', keyForm: 'aws',
    promises: { owner: 'there', ends: 'here', area: 'there', foundAfter: 60, ownFacts: 'memory strategies' },
    addressOf: ofAgentCore,
    open: ({ settings, key, fetch, identities }) => agentCore({
      address: ofAgentCore(settings), memory: settings.place!.memory!, fetch,
      signIn: identities.amazon({ service: 'bedrock-agentcore', region: settings.place!.region!, key: settings.signIn === 'key' ? key : null }),
    }),
  },
  azurefoundry: {
    title: 'Azure AI Foundry', vendor: 'Microsoft', address: null, addressExample: 'https://acme.services.ai.azure.com/api/projects/agents', needsAddress: true,
    fields: [
      { name: 'store', form: /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/, message: 'use the name of the memory store, such as agents', example: 'agents' },
      { name: 'tenant', form: /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/, message: 'use the id of the tenant or its domain', example: '00000000-0000-0000-0000-000000000000', onlyWith: ['key'] },
      { name: 'client', form: /^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/, message: 'use the client id, such as 00000000-0000-0000-0000-000000000000', example: '00000000-0000-0000-0000-000000000000', optionalWith: ['machine', 'workload'] },
    ],
    signIn: ['machine', 'workload', 'key'], keyAt: 'https://entra.microsoft.com/',
    promises: { owner: 'here', ends: 'here', area: 'here', foundAfter: null, ownFacts: 'update_memories' },
    addressOf: ({ address }) => address!,
    open({ settings, key, fetch, identities }) {
      const { address, place = {}, signIn = 'machine', signInAddress } = settings
      return azureFoundry({ address: address!, store: place.store!, fetch, signIn: identities.microsoft({ host: new URL(address!).hostname, way: signIn, ...place, ...(signInAddress !== undefined && { signInAddress }), key }) })
    },
  },
  vertex: {
    title: 'Vertex AI Memory Bank', vendor: 'Google', address: null, addressExample: 'https://europe-west4-aiplatform.googleapis.com',
    fields: [
      { name: 'project', form: /^([a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{1,20})$/, message: 'use the id of a Google Cloud project, such as acme-agents', example: 'acme-agents' },
      { name: 'region', form: /^[a-z]+(-[a-z]+)*\d*$/, message: 'use the name of a region of Google Cloud, such as europe-west4', example: 'europe-west4', choices: ['europe-west1', 'europe-west2', 'europe-west3', 'europe-west4', 'europe-west6', 'europe-west8', 'europe-southwest1', 'us-central1', 'us-east4', 'us-west1', 'northamerica-northeast1', 'southamerica-east1', 'asia-east1', 'asia-northeast1', 'asia-south1', 'asia-southeast1', 'australia-southeast1'] },
      { name: 'engine', form: /^[a-z0-9][a-z0-9-]{0,62}$/, message: 'use the id of the instance of Agent Engine, such as 1234567890123456789', example: '1234567890123456789' },
    ],
    signIn: ['machine', 'key'], keyAt: 'https://console.cloud.google.com/iam-admin/serviceaccounts', keyForm: 'service_account',
    promises: { owner: 'there', ends: 'there', area: 'there', foundAfter: null, ownFacts: 'memories:generate' },
    addressOf: ofVertex,
    open: (options) => vertexMemoryBank(engineIn(options)),
    talks: { title: 'Vertex AI Sessions', open: (options) => vertexSessions(engineIn(options)) },
  },
} as const satisfies Record<string, MemoryServiceKind>
export type MemoryServiceName = keyof typeof MEMORY_SERVICES
export const MEMORY_SERVICE_NAMES = Object.keys(MEMORY_SERVICES) as [MemoryServiceName, ...MemoryServiceName[]]

export const memoryServiceKind = (name: string): MemoryServiceKind | null => (Object.hasOwn(MEMORY_SERVICES, name) ? MEMORY_SERVICES[name as MemoryServiceName] : null)
