/** `connection:prove model <kind>` (RDY-4): one model of a connection, with the questions that agents ask, and with the count of its maker beside ours. */
import { z } from 'zod'
import { askOne, type ConnectionSettings, readModelSettings } from '../../../packages/agent-runtime/src/models/index.ts'
import { systemClock } from '../../../packages/agent-runtime/src/clock/index.ts'
import { modelDoor, modelPlan, Proof } from '../../../packages/agent-runtime/src/proof/index.ts'
import { namedSecrets, settingsIn, wrongIn } from './files.ts'
import type { Asked, Prepared } from './prepared.ts'

const TITLES = {
  'openai-compatible': 'OpenAI and compatible services', anthropic: 'Anthropic', 'azure-openai': 'Azure OpenAI', 'amazon-bedrock': 'Amazon Bedrock', 'google-vertex': 'Google Vertex AI',
} as const satisfies Partial<Record<ConnectionSettings['kind'], string>>
export type ModelKind = keyof typeof TITLES
export const MODELS = Object.keys(TITLES) as ModelKind[]
export const titleOfModel = (kind: ModelKind): string => TITLES[kind]
const AREA = 'check'
const NAME = 'to-prove'
const Both = z.strictObject({ connection: z.record(z.string(), z.unknown()), model: z.union([z.string(), z.record(z.string(), z.unknown())]) }, { error: 'it has "connection" and "model", and nothing else.' })

export async function prepareModel({ system, terminal, fetch, options }: Asked): Promise<Prepared> {
  const kind = system as ModelKind
  const file = options.settings
  const reading = Both.safeParse(settingsIn(file, 'settings', EXAMPLES[kind]))
  if (!reading.success) throw wrongIn(file!, 'it has "connection" and "model", and nothing else.')
  const { connection, model } = reading.data
  if (connection.kind !== undefined && connection.kind !== kind) throw wrongIn(file!, `the connection is of the kind ${String(connection.kind)}, and not ${kind}.`)
  const settings = readModelSettings({ connections: { [NAME]: { kind, ...connection } }, areas: { [AREA]: { main: { connection: NAME, ...(typeof model === 'string' ? { model } : model) } } } })
  if (!settings.ok) throw wrongIn(file!, settings.problems.map((one) => ('path' in one ? `${String(one.path)}: ` : '') + one.message).join('; '))
  const { connections, areas } = settings.settings
  const chosen = areas[AREA]!.main!
  const secrets = await namedSecrets(terminal, connections)
  const mayCost = !options['reads-only'] && (await terminal.yes('May the check also send the longest text that this model reads, one that is longer, and up to 200 short questions until it takes no more? That costs as much as two of its longest texts.'))
  const door = await modelDoor({
    connection: connections[NAME]!, chosen, fetch, today: new Date().toISOString().slice(0, 10),
    askWith: (line) => {
      const ask = askOne({ connectionsOf: () => connections, secrets, network: { fetch: line.fetch, secrets: [] }, stops: { covering: () => Promise.resolve(null) }, tell: () => Promise.resolve(), clock: systemClock, ...(line.hears && { hears: line.hears }) })
      return (one, signal) => ask(AREA, one, signal)
    },
  })
  return {
    system, title: TITLES[kind], with: 'real_account', place: { id: `${kind} ${chosen.model}`, name: chosen.model }, makes: false,
    says: ['The check asks this model some short questions with made-up words. They cost what questions cost.'],
    begin: (more) => new Proof(modelPlan({ door, mayCost }), more), close: () => Promise.resolve(),
  }
}

const example = (...lines: string[]): string => `connection:\n${lines.map((line) => `  ${line}\n`).join('')}`
export const EXAMPLES: Readonly<Record<ModelKind, string>> = {
  'openai-compatible': `${example('address: https://api.openai.com/v1', 'key: { env: OPENAI_API_KEY }', 'api: responses')}model: the-name-of-the-model\n`,
  anthropic: `${example('key: { env: ANTHROPIC_API_KEY }')}model: the-name-of-the-model\n`,
  'azure-openai': `${example('address: https://example.openai.azure.com', 'access: machine')}model: the-name-of-the-deployment\n`,
  'amazon-bedrock': `${example('region: eu-central-1', 'access: machine')}model: the-id-of-the-model\n`,
  'google-vertex': `${example('project: example-shop', 'location: europe-west4', 'access: machine')}model: the-name-of-the-model\n`,
}
