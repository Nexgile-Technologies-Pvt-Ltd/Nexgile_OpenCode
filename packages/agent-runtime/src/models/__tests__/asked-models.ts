/**
 * Models of vendors, for the scripts that ask them questions (`knowledge/__tests__/forty/real-models.ts`, `calculations/__tests__/thirty/real-models.ts`).
 * They cost money. The file has connections as in the settings of the Runtime (docs/agents/models.md) and the models to ask:
 *
 *     connections:
 *       first: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
 *     models:
 *       - { connection: first, model: <name>, prices: { input: "…", output: "…" } }
 */
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { PlayedStops } from '../../agent-step/__tests__/support.ts'
import type { ModelClient } from '../../contracts/index.ts'
import { createModelClient, localSecrets, readModelSettings } from '../index.ts'

/** What the calls used, beside the answers. */
export interface Used {
  calls: number
  input: number
  output: number
  costUsd: number
}

export interface AskedModel {
  name: string
  client: ModelClient
  used: Used
}

interface File {
  connections: Record<string, unknown>
  /** With the other fields of a model too, such as `thinking` and `temperature`. */
  models: Array<{ connection: string; model: string; prices?: { input: string; output: string } }>
}

/** Each model of the file, one after the other. Each has its own count. */
export function askedModels(path: string): AskedModel[] {
  const { connections, models } = parse(readFileSync(path, 'utf8')) as File
  return models.map((model) => ({ name: model.model, ...counted(clientFor(connections, model)) }))
}

function counted(client: ModelClient): { client: ModelClient; used: Used } {
  const used: Used = { calls: 0, input: 0, output: 0, costUsd: 0 }
  const counting: ModelClient = {
    highestCost: (...of) => client.highestCost(...of),
    async call(...of) {
      const answer = await client.call(...of)
      used.calls++
      if (answer.kind === 'answer') {
        used.input += answer.usage.input + answer.usage.cacheRead + answer.usage.cacheWrite
        used.output += answer.usage.output
        used.costUsd += Number(answer.costUsd ?? 0)
      }
      return answer
    },
  }
  return { client: counting, used }
}

function clientFor(connections: File['connections'], main: File['models'][number]): ModelClient {
  const { connection } = main
  const reading = readModelSettings({ connections: { [connection]: connections[connection] }, areas: { finance: { main } } })
  if (!reading.ok) throw new Error(reading.problems.map((problem) => JSON.stringify(problem)).join('\n'))
  return createModelClient({
    settings: () => reading.settings, secrets: localSecrets(process.env), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => false, stops: new PlayedStops(),
    clock: { now: () => new Date(), waitUntil: (time) => Bun.sleep(Math.max(0, time.getTime() - Date.now())) }, tell: async (notice) => console.error(JSON.stringify(notice)),
  })
}
