/**
 * Asks every model of the settings one short question, before an agent needs it: does it answer, can it call a tool, what is it called and
 * what did it cost. One for the search by meaning makes the vectors of two texts. It needs no running Runtime and no database, and writes nothing. docs/agents/models.md is the guide.
 */
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { ModelAnswer, ModelClient, ModelRequest } from '@nexgile/agent-runtime/contracts'
import { createModelClient, EMBEDDING_ROLE, localSecrets } from '@nexgile/agent-runtime/models'
import { createVectorModels, VectorProblem, type VectorModels } from '@nexgile/agent-runtime/search'
import type { Output } from './main.ts'
import { openOutside, type Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

const QUESTION: Pick<ModelRequest, 'instructions' | 'messages' | 'tools' | 'maxOutputTokens' | 'releaseDigest'> = {
  releaseDigest: '',
  instructions: 'You help to check a connection. Do exactly what you are asked for.',
  messages: [{ role: 'user', text: 'Call the tool "note" with the word "ready".' }],
  tools: [{ name: 'note', description: 'Writes down one word.', input: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false } }],
  // A model that thinks first needs some of it
  maxOutputTokens: 2_000,
}

interface Asked {
  area: string
  role: string
  name: string
  /** Every place that uses this model on this connection: it is asked once for all of them. */
  usedAs: string[]
}

function modelsOf({ areas }: Settings['models']): Asked[] {
  const found = new Map<string, Asked>()
  for (const [area, roles] of Object.entries(areas)) {
    for (const [role, { connection, model }] of Object.entries(roles)) {
      const name = `${model} on "${connection}"`
      const known = found.get(name)
      if (known) known.usedAs.push(`${area}.${role}`)
      else found.set(name, { area, role, name, usedAs: [`${area}.${role}`] })
    }
  }
  return [...found.values()]
}

function wordsOf(answer: ModelAnswer, seconds: string): { isGood: boolean; text: string } {
  if (answer.kind === 'failed') return { isGood: false, text: `${answer.message} (${answer.code})` }
  const { message, model, usage, costUsd } = answer
  const cost = costUsd === null ? 'its price is not known: write "prices" for it' : `${costUsd} US dollars`
  const does = message.toolCalls.some(({ name }) => name === 'note') ? 'answers and calls tools' : 'answers, and did not call the tool that it was asked to call. An agent with tools needs a model that does'
  return { isGood: true, text: `${does}. ${model.version ?? 'It names no version'}, ${seconds} seconds, ${usage.input + usage.cacheRead + usage.cacheWrite} tokens in and ${usage.output} out, ${cost}` }
}

/** Two texts in two languages that say the same, and that a search has to find together. */
const SAME = { question: 'Wie viel Urlaub habe ich im Jahr?', passage: { heading: 'Leave', text: 'Everybody has 30 days of holiday in a year.' } }

async function vectorsOf(models: VectorModels, area: string, signal = new AbortController().signal): Promise<{ isGood: boolean; text: string }> {
  const begun = performance.now()
  const seconds = () => ((performance.now() - begun) / 1000).toFixed(1)
  try {
    const { model } = models.of(area)!
    const question = await model.question(SAME.question, signal)
    const { vectors: [passage], tokens } = await model.passages([SAME.passage], signal)
    if (!question || !passage) return { isGood: false, text: 'it gave no vector for a usual sentence' }
    const likeness = question.reduce((sum, n, i) => sum + n * passage[i]!, 0)
    return { isGood: true, text: `makes vectors of ${question.length} numbers. A question and its answer in another language have the likeness ${likeness.toFixed(2)}. ${seconds()} seconds${tokens === null ? '' : `, ${tokens} tokens for one text`}` }
  } catch (err) {
    if (err instanceof VectorProblem) return { isGood: false, text: `${err.message} (${err.code})` }
    throw err
  }
}

/** The answer is the exit code: 1 when one of them does not answer. */
export async function tryModels(settings: Settings, output: Output, env: Environment, signal?: AbortSignal): Promise<number> {
  const asked = modelsOf(settings.models)
  if (asked.length === 0) {
    output.err('The settings name no model: write "models" with "connections" and "areas".')
    return 1
  }
  const network = await openOutside(settings, env)
  const client: ModelClient = createModelClient({
    settings: () => settings.models,
    secrets: localSecrets(env, settings.folder),
    network,
    reserveTested: () => Promise.resolve(false),
    stops: { covering: () => Promise.resolve(null) },
    tell: () => Promise.resolve(),
    clock: systemClock,
  })
  const vectors = createVectorModels({ connections: settings.models.connections, choiceOf: (area) => settings.models.areas[area]?.[EMBEDDING_ROLE], secrets: localSecrets(env, settings.folder), network, clock: systemClock })
  let isAllGood = true
  try {
    for (const { area, role, name, usedAs } of asked) {
      const begun = performance.now()
      const { isGood, text } = role === EMBEDDING_ROLE ? await vectorsOf(vectors, area, signal) : wordsOf(await client.call({ ...QUESTION, areaId: area, role }, signal), ((performance.now() - begun) / 1000).toFixed(1))
      isAllGood &&= isGood
      output.out(`${isGood ? 'ok    ' : 'FAILED'} ${name} (${usedAs.join(', ')}): ${text}`)
    }
  } finally {
    await vectors.close()
  }
  return isAllGood ? 0 : 1
}
