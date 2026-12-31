/** Each service that looks at texts for the check of a connection (RDY-4): our made-up copy of it. */
import { type CloudKind, type CloudServer, createCompanyChecks } from '../../../company-checks/index.ts'
import type { TextDoor } from '../../cloud-checks/plan.ts'
import { type ContentVendors, KNOWN, MADE_UP_AWS, MADE_UP_KEY } from '../../../testing/content-vendors.ts'

const all = <Kind extends CloudKind>(vendors: ContentVendors, kind: Kind, path = '') => ({ kind, id: 'cloud', name: 'Cloud', timeoutMs: 5_000, target: { url: `${vendors.address}${path}`, headers: {}, tls: {} } })
const KEY = { env: 'CLOUD_KEY' }
const SERVERS: Record<CloudKind, (vendors: ContentVendors) => CloudServer> = {
  'azure-content-safety': (vendors) => ({ ...all(vendors, 'azure-content-safety'), access: { key: KEY }, signInAddress: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com', lists: KNOWN.lists, orders: true }),
  'azure-ai-language': (vendors) => ({ ...all(vendors, 'azure-ai-language'), access: { key: KEY }, signInAddress: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com', language: 'auto', categories: [], sure: 0.5 }),
  'bedrock-guardrail': (vendors) => ({ ...all(vendors, 'bedrock-guardrail'), region: KNOWN.region, guardrail: KNOWN.guardrail, version: '3', access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } }),
  'model-armor': (vendors) => ({ ...all(vendors, 'model-armor'), project: KNOWN.project, location: KNOWN.location, template: KNOWN.template, access: 'machine' }),
  'nemo-guardrails': (vendors) => ({ ...all(vendors, 'nemo-guardrails', '/v1/checks'), config: KNOWN.config, model: 'made-up-model', access: { key: KEY } }),
}
const KEYS: Record<string, string> = { CLOUD_KEY: MADE_UP_KEY, AWS_ID: MADE_UP_AWS.accessKeyId, AWS_SECRET: MADE_UP_AWS.secretAccessKey }

export function textsToProve(vendors: ContentVendors, kind: CloudKind): TextDoor {
  const read = (place: unknown) => Promise.resolve(KEYS[(place as { env: string }).env]!)
  return createCompanyChecks({
    servers: [SERVERS[kind](vendors)], checksOf: () => ({}), send: vendors.fetch, env: vendors.env, clock: { now: () => new Date() }, log: { warn: () => {} }, store: { inArea: () => Promise.reject(new Error('A check keeps nothing.')) },
    own: { read }, readKey: (_area, _server, place) => read(place),
  }).doorTo('sales', 'cloud')!
}
