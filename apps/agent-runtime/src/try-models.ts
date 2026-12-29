/**
 * Asks every model of the settings a few short questions, before an agent needs it: does it answer, can it call a tool, answer in a shape, read a picture
 * and send its words while it writes them, what is it called and what did it cost. Those that only step in are asked too. One for the search by meaning makes the vectors of two texts, and one that
 * sorts what was found says which of two texts answers a question. It needs no running Runtime and no database, and writes nothing. docs/agents/models.md is the guide.
 */
import { systemClock } from '@nexgile/agent-runtime/clock'
import { askOne, azureTokens, callsTheTool, connectionsIn, EMBEDDING_ROLE, isRoleOfSearch, localSecrets, type ModelChoice, type ModelLine, type ModelLines, type ModelQuestion, modelsInOrder, modelsOfLevels, type ModelTried, SORTING_ROLE, tryOne } from '@nexgile/agent-runtime/models'
import { createVectorModels, type SearchModelTried, trySorting, tryVectors } from '@nexgile/agent-runtime/search'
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

function wordsOf({ first: answer, firstMs, lines, usage, costUsd }: ModelTried): { isGood: boolean; text: string; lines: ModelLines } {
  if (answer.kind === 'failed') return { isGood: false, text: `${answer.message} (${answer.code})`, lines: {} }
  const { model, leftOut = [] } = answer
  const cost = costUsd === null ? 'its price is not known: write "prices" for it' : `${costUsd} US dollars`
  const does = callsTheTool(answer) ? 'answers and calls tools' : 'answers, and did not call the tool that it was asked to call. An agent with tools needs a model that does'
  const { answers: _answers, tool: _tool, ...more } = lines
  return {
    isGood: true, lines: more,
    text: `${does}. ${model.version ?? 'It names no version'}, ${inSeconds(firstMs)} seconds, ${usage.input + usage.cacheRead + usage.cacheWrite} tokens in and ${usage.output} out, ${cost}${leftOut.length === 0 ? '' : `. It does not take ${leftOut.map((name) => (name === 'top_p' ? 'top-p' : name)).join(' and ')}, so that is left out`}`,
  }
}

const inSeconds = (ms: number): string => (ms / 1000).toFixed(1)

const ofSearch = ({ problem, line, tokens }: SearchModelTried): ReturnType<typeof wordsOf> =>
  problem
    ? { isGood: false, text: `${problem.message} (${problem.code})`, lines: {} }
    : { isGood: true, text: `${line.message!.replace(/^It /, '')} ${inSeconds(line.ms!)} seconds${tokens === null ? '' : `, ${tokens} tokens for one text`}`, lines: {} }

/** What the page "Models" says of the same question. */
const ASKED: Record<Exclude<ModelQuestion, 'answers' | 'tool' | 'vectors' | 'sorts'>, string> = {
  shape: 'answers in a shape',
  stream: 'sends its words while it writes them',
  picture: 'reads a picture',
}
const STATES: Record<ModelLine['state'], string> = { yes: 'yes', no: 'no', not_tested: 'not tested' }
const lineOf = (asked: string, { state, message, ms }: ModelLine): string => `       ${asked}: ${STATES[state]}${state === 'yes' && ms !== null ? `, ${inSeconds(ms)} seconds` : ''}${message === null ? '' : `. ${message}`}`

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
      const { isGood, text, lines } =
        role === EMBEDDING_ROLE ? ofSearch(await tryVectors(vectors, area, signal))
        : role === SORTING_ROLE ? ofSearch(await trySorting(vectors, area, signal))
        : wordsOf(await tryOne(ask, area, connectionsIn(settings.models, area), chosen, { signal }))
      isAllGood &&= isGood
      output.out(`${isGood ? 'ok    ' : 'FAILED'} ${name} (${usedAs.join(', ')}): ${text}`)
      for (const [question, asked] of Object.entries(ASKED)) if (lines[question as ModelQuestion]) output.out(lineOf(asked, lines[question as ModelQuestion]!))
    }
  } finally {
    await vectors.close()
  }
  return isAllGood ? 0 : 1
}
