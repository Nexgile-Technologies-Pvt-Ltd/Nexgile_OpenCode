/** `connection:prove cloud-check <service>` (RDY-4): a service that looks at texts, in English and in German, with your own texts for your own rules. */
import { CannotSignIn } from '../cannot-sign-in.ts'
import { z } from 'zod'
import { cloudChecks, cloudServer, nemoCheck } from '../../../apps/agent-runtime/src/cloud-check-settings.ts'
import { CLOUD_KINDS, type CloudKind, type CloudServer, createCompanyChecks } from '../../../packages/agent-runtime/src/company-checks/index.ts'
import { Proof, TEXT_TITLES, textPlan } from '../../../packages/agent-runtime/src/proof/index.ts'
import { namedSecrets, settingsIn, wrongIn } from './files.ts'
import type { Asked, Prepared } from './prepared.ts'

export const CLOUD_CHECKS = CLOUD_KINDS
export const titleOfCheck = (kind: CloudKind): string => TEXT_TITLES[kind]
const SECONDS = 10
const common = { name: z.string().max(100).optional(), seconds: z.number().min(0.1).max(30).default(SECONDS) }
const Server = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('nemo-guardrails'), url: z.url(), ...common, ...nemoCheck }), ...cloudChecks({ web: z.url({ protocol: /^https$/ }), common })])
type Given = z.output<typeof Server>

function serverOf(given: Given): CloudServer {
  const all = { id: 'check', name: TEXT_TITLES[given.kind], timeoutMs: Math.round(given.seconds * 1_000) }
  if (given.kind !== 'nemo-guardrails') return cloudServer(given, all)
  const { url, config, model, access } = given
  return { kind: given.kind, ...all, target: { url, headers: {}, tls: {} }, config, model, access }
}

export async function prepareCloudCheck({ system, terminal, fetch, options }: Asked): Promise<Prepared> {
  const kind = system as CloudKind
  const file = options.settings
  const given = { kind, ...settingsIn(file, 'settings', EXAMPLES[kind]) }
  if (given.kind !== kind) throw wrongIn(file!, `it is for ${String(given.kind)}, and not for ${kind}.`)
  const reading = Server.safeParse(given)
  if (!reading.success) throw wrongIn(file!, reading.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; '))
  const server = serverOf(reading.data)
  const secrets = await namedSecrets(terminal, reading.data)
  const door = createCompanyChecks({
    servers: [server], checksOf: () => ({}), send: (url, init) => fetch(url, init), clock: { now: () => new Date() }, log: { warn: () => {} }, store: { inArea: () => Promise.reject(new Error('A check keeps nothing.')) },
    own: secrets, readKey: (_area, _server, place) => ('env' in place || 'file' in place ? secrets.read(place) : Promise.reject(new CannotSignIn('This command reads no vault. Name the secret as { env: ITS_NAME }, and it asks for it.'))),
  }).doorTo('check', 'check')!
  const own = [...options.found.map((text) => ({ text, isFound: true })), ...options.passes.map((text) => ({ text, isFound: false }))]
  return {
    system, title: TEXT_TITLES[kind], with: 'real_account', place: { id: `${kind} ${server.target.url}`, name: placeOf(reading.data) }, makes: false,
    says: ['The check sends short made-up texts there, some of them rude or a threat, because the service has to find them.'],
    begin: (more) => new Proof(textPlan({ door, own }), more), close: () => Promise.resolve(),
  }
}
const placeOf = (given: Given): string => (given.kind === 'bedrock-guardrail' ? given.guardrail : given.kind === 'model-armor' ? given.template : given.kind === 'nemo-guardrails' ? given.config : new URL(given.url).hostname)

export const EXAMPLES: Readonly<Record<CloudKind, string>> = {
  'azure-content-safety': 'url: https://example.cognitiveservices.azure.com\naccess: { key: { env: CONTENT_SAFETY_KEY } }\n',
  'azure-ai-language': 'url: https://example.cognitiveservices.azure.com\naccess: { key: { env: LANGUAGE_KEY } }\n',
  'bedrock-guardrail': 'region: eu-central-1\nguardrail: abc123def456\nversion: 3\naccess: machine\n',
  'model-armor': 'project: example-shop\nlocation: europe-west4\ntemplate: agents\naccess: machine\n',
  'nemo-guardrails': 'url: https://guardrails.example.com/v1/checks\nconfig: agents\nmodel: the-name-of-the-model\n',
}
