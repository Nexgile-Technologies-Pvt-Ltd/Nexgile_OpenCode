/**
 * Asks every model of the settings one short question, before an agent needs it: does it answer, can it call a tool, what is it called and
 * what did it cost. Those that only step in are asked too. One for the search by meaning makes the vectors of two texts, and one that
 * sorts what was found says which of two texts answers a question. It needs no running Runtime and no database, and writes nothing. docs/agents/models.md is the guide.
 */
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { ModelAnswer } from '@nexgile/agent-runtime/contracts'
import { askOne, azureTokens, callsTheTool, connectionsIn, EMBEDDING_ROLE, isRoleOfSearch, localSecrets, type ModelChoice, modelsInOrder, modelsOfLevels, SORTING_ROLE } from '@nexgile/agent-runtime/models'
import { createVectorModels, VectorProblem, type VectorModels } from '@nexgile/agent-runtime/search'
import type { Output } from './main.ts'
import { openOutside, type Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

interface Asked {
  area: string
  role: string
  chosen: ModelChoice
  name: string
  /** Every place that uses this model on this connection: it is asked once for all of them. */
  usedAs: string[]
}

/** Where each model of a role stands. */
const placesOf = (choice: ModelChoice): Array<[place: string, chosen: ModelChoice]> => [
  ...modelsInOrder(choice).map((one, index): [string, ModelChoice] => [index === 0 ? '' : `, number ${index + 1}`, one]),
  ...(choice.levels ? modelsOfLevels(choice.levels).map(([level, one]): [string, ModelChoice] => [`, ${LEVELS_IN_WORDS[level]}`, { ...one, thinking: choice.thinking }]) : []),
]
const LEVELS_IN_WORDS = { easy: 'for easy requests', hard: 'for hard requests', decides: 'to say how hard a request is' } as const

function modelsOf({ areas }: Settings['models']): Asked[] {
  const found = new Map<string, Asked>()
  for (const [area, roles] of Object.entries(areas)) {
    for (const [role, first] of Object.entries(roles)) for (const [place, chosen] of placesOf(first)) {
      const name = `${chosen.model} on "${chosen.connection}"`
      // one name on one server can be a model that writes and one that sorts, and each is asked in its own way
      const key = `${isRoleOfSearch(role) ? role : ''} ${name}`
      const known = found.get(key)
      const usedAs = `${area}.${role}${place}`
      if (known) known.usedAs.push(usedAs)
      else found.set(key, { area, role, chosen, name, usedAs: [usedAs] })
    }
  }
  return [...found.values()]
}

function wordsOf(answer: ModelAnswer, seconds: string): { isGood: boolean; text: string } {
  if (answer.kind === 'failed') return { isGood: false, text: `${answer.message} (${answer.code})` }
  const { model, usage, costUsd, leftOut = [] } = answer
  const cost = costUsd === null ? 'its price is not known: write "prices" for it' : `${costUsd} US dollars`
  const does = callsTheTool(answer) ? 'answers and calls tools' : 'answers, and did not call the tool that it was asked to call. An agent with tools needs a model that does'
  return { isGood: true, text: `${does}. ${model.version ?? 'It names no version'}, ${seconds} seconds, ${usage.input + usage.cacheRead + usage.cacheWrite} tokens in and ${usage.output} out, ${cost}${leftOut.length === 0 ? '' : `. It does not take ${leftOut.map((name) => (name === 'top_p' ? 'top-p' : name)).join(' and ')}, so that is left out`}` }
}

/** Two texts in two languages that say the same, and that a search has to find together. */
const SAME = { question: 'Wie viel Urlaub habe ich im Jahr?', passage: { heading: 'Leave', text: 'Everybody has 30 days of holiday in a year.' } }

/** `work`: with how long it has taken by then, in seconds. */
async function triedBy(work: (seconds: () => string) => Promise<{ isGood: boolean; text: string }>): Promise<{ isGood: boolean; text: string }> {
  const begun = performance.now()
  return work(() => ((performance.now() - begun) / 1000).toFixed(1)).catch((err: unknown) => {
    if (err instanceof VectorProblem) return { isGood: false, text: `${err.message} (${err.code})` }
    throw err
  })
}

const vectorsOf = (models: VectorModels, area: string, signal: AbortSignal) =>
  triedBy(async (seconds) => {
    const { model } = models.of(area)!
    const question = await model.question(SAME.question, signal)
    const { vectors: [passage], tokens } = await model.passages([SAME.passage], signal)
    if (!question || !passage) return { isGood: false, text: 'it gave no vector for a usual sentence' }
    const likeness = question.reduce((sum, n, i) => sum + n * passage[i]!, 0)
    return { isGood: true, text: `makes vectors of ${question.length} numbers. A question and its answer in another language have the likeness ${likeness.toFixed(2)}. ${seconds()} seconds${tokens === null ? '' : `, ${tokens} tokens for one text`}` }
  })

const OTHER = 'The pool opens at eight o\'clock.'
const sortingOf = (models: VectorModels, area: string, signal: AbortSignal) =>
  triedBy(async (seconds) => {
    const model = models.sorting(area)
    if (!model) return { isGood: false, text: 'its files are not in the folder beside the one that the settings name: docs/agents/search.md says how they come there' }
    const [other, answer] = await model.scores(SAME.question, [OTHER, SAME.passage.text], signal)
    if (!(answer! > other!)) return { isGood: false, text: 'it put a text about something else before the answer to a question in another language' }
    return { isGood: true, text: `sorts texts, and put the answer to a question in another language first. ${seconds()} seconds` }
  })

/** The answer is the exit code: 1 when one of them does not answer. */
export async function tryModels(settings: Settings, output: Output, env: Environment, signal = new AbortController().signal): Promise<number> {
  const asked = modelsOf(settings.models)
  if (asked.length === 0) {
    output.err('The settings name no model: write "models" with "connections" and "areas".')
    return 1
  }
  const network = await openOutside(settings, env)
  const secrets = localSecrets(env, settings.folder)
  const azure = azureTokens({ fetch: network.fetch, own: secrets, now: () => systemClock.now(), env })
  const ask = askOne({
    connectionsOf: (area) => connectionsIn(settings.models, area),
    secrets,
    network,
    azure,
    stops: { covering: () => Promise.resolve(null) },
    tell: () => Promise.resolve(),
    clock: systemClock,
  })
  const vectors = createVectorModels({ connectionsOf: (area) => connectionsIn(settings.models, area), choiceOf: (area) => settings.models.areas[area]?.[EMBEDDING_ROLE], sortingChoiceOf: (area) => settings.models.areas[area]?.[SORTING_ROLE], secrets, network, azure, clock: systemClock })
  let isAllGood = true
  try {
    for (const { area, role, chosen, name, usedAs } of asked) {
      const begun = performance.now()
      const { isGood, text } = role === EMBEDDING_ROLE ? await vectorsOf(vectors, area, signal) : role === SORTING_ROLE ? await sortingOf(vectors, area, signal) : wordsOf(await ask(area, chosen, signal), ((performance.now() - begun) / 1000).toFixed(1))
      isAllGood &&= isGood
      output.out(`${isGood ? 'ok    ' : 'FAILED'} ${name} (${usedAs.join(', ')}): ${text}`)
    }
  } finally {
    await vectors.close()
  }
  return isAllGood ? 0 : 1
}
