/** The model that helps `draft-map`: the customer's own connection out of a file with `models:`, as in docs/agents/models.md. */
import { readFile } from 'node:fs/promises'
import { parse as parseYaml } from 'yaml'
import type { DraftModel, ModelPrice } from '@nexgile/agent-ontology/from-sql'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { openNetwork, networkSettings } from '@nexgile/agent-runtime/http'
import { createModelClient, listedModel, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { draftModel } from '@nexgile/agent-runtime/sql-reader'
import { count, number, WrongCall } from './draft-map-file.ts'

export const BOTH_NEEDED = '--models and --area belong together: the file with the connections, and the area whose model is asked.'

export interface OpenedModel { model: DraftModel; name: string; price: ModelPrice | null }

export async function openModel(path: string, area: string, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<OpenedModel> {
  const text = await readFile(path, 'utf8').catch((error: { code?: string }) => { throw new WrongCall(`${path} cannot be read (${error.code ?? 'unknown'}).`) })
  let file: unknown
  try {
    file = parseYaml(text)
  } catch {
    // The message of the parser shows the line, and a key can stand in it
    throw new WrongCall(`${path} cannot be read: it is not YAML.`)
  }
  const { models, network } = (typeof file === 'object' && file !== null ? file : {}) as { models?: unknown; network?: unknown }
  const read = readModelSettings(models)
  const net = networkSettings.safeParse(network ?? {})
  if (!read.ok) throw new WrongCall([`${path}:`, ...read.problems.map((problem) => `- ${problem.field}: ${problem.message}`)].join('\n'))
  if (!net.success) throw new WrongCall([`${path}:`, ...net.error.issues.map((issue) => `- network.${issue.path.join('.')}: ${issue.message}`)].join('\n'))
  const choice = read.settings.areas[area]?.main
  if (!choice) throw new WrongCall(`${path} names no model "main" for the area "${area}".`)
  const secrets = localSecrets(env)
  const network_ = await openNetwork({ settings: net.data, secret: (place) => secrets.read(place), readFile: (one) => readFile(one, 'utf8'), env })
  const client = createModelClient({ settings: () => read.settings, secrets, network: network_, reserveTested: async () => false, stops: { covering: async () => null }, tell: async () => {}, clock: systemClock })
  const connection = read.settings.connections[choice.connection]!
  // what runs on this machine makes vectors and writes nothing, and the settings refuse it as the "main" model
  const prices = choice.prices ?? (connection.kind === 'on-this-machine' ? null : await listedModel(connection, choice.knownAs ?? choice.model, choice.model))?.prices
  return { model: draftModel(client, area, signal), name: choice.model, price: prices ? { input: prices.input, output: prices.output, currency: 'USD' } : null }
}

/** What it would cost, said before anything is sent. */
export const sayCost = (name: string, { modelQuestions, inputTokens, outputTokens, cost }: { modelQuestions: number; inputTokens: number; outputTokens: number; cost: { amount: string; currency: string } | null }): string =>
  `The model "${name}" would get ${count(modelQuestions, 'question')}: about ${number(inputTokens)} tokens in and ${number(outputTokens)} out${cost ? `, about ${cost.amount} ${cost.currency}` : '. Nobody set a price for it'}.`
