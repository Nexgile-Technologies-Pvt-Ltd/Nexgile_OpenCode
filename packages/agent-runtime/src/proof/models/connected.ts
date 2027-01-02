/** The door of a check over a connection to a model, with the calls that the agents of an area make. */
import type { Fetch } from '../../http/index.ts'
import type { AskModel, ConnectionSettings, HeardAnswer, ModelChoice } from '../../models/index.ts'
import { endOfModel, IN_LINE_OF_A_CHECK_MS, isOfMachine, listedModel } from '../../models/index.ts'
import type { ModelDoor } from './plan.ts'
import { listening, watching } from './vendor-count.ts'

export interface ModelConnected {
  connection: ConnectionSettings
  chosen: ModelChoice
  /** The line to the vendor, and how a model is asked over one: `askOne` with everything else that it needs. */
  fetch: Fetch
  askWith(line: { fetch: Fetch; inLineMs: number; hears?(): HeardAnswer }): (chosen: ModelChoice, signal: AbortSignal) => AskModel
  today: string
}

const TITLES: Record<ConnectionSettings['kind'], string> = {
  'openai-compatible': 'OpenAI and compatible services', 'google-gemini': 'Google Gemini', anthropic: 'Anthropic', 'azure-openai': 'Azure OpenAI', 'amazon-bedrock': 'Amazon Bedrock', 'google-vertex': 'Google Vertex AI', 'on-this-machine': 'On this machine',
}

export async function modelDoor({ connection, chosen, fetch, askWith, today }: ModelConnected): Promise<ModelDoor> {
  // the library of Amazon sends by itself, so there is no line here to look at
  const isAmazon = connection.kind === 'amazon-bedrock'
  const [watched, heard] = [watching(fetch), listening()]
  const ask = askWith({ fetch: watched.fetch, inLineMs: IN_LINE_OF_A_CHECK_MS, ...(isAmazon && { hears: heard.hears }) })
  const knownAs = chosen.knownAs ?? chosen.model
  const listed = connection.kind === 'on-this-machine' ? null : await listedModel(connection, knownAs, chosen.model)
  const end = endOfModel(connection, knownAs)
  return {
    system: connection.kind, title: TITLES[connection.kind], ask: (signal) => ask(chosen, signal), seen: isAmazon ? heard.seen : watched.seen,
    sees: chosen.sees ?? listed?.sees ?? null, contextTokens: chosen.contextTokens ?? listed?.contextTokens ?? null, isKeyless: isOfMachine(connection), ends: end && { day: end.day, isFixed: end.isFixed }, today,
  }
}
