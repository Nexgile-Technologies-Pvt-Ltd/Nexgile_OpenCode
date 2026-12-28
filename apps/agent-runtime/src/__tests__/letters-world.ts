/**
 * The example "incoming-letters" (FLW-6) in the area `finance`: it says what a letter is about, finds the best earlier answer, and writes until an answer is
 * good enough. Its model is made up and answers over HTTP, so that a program of its own process reaches it too.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type MadeUpScores, scoreReply } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'

const LETTERS = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/incoming-letters')
/** Each with what a million tokens cost, in and out. */
const MODELS = { main: ['3.00', '15.00'], small: ['0.25', '1.25'], judge: ['3.00', '15.00'] }

/** What stands in the settings of an area about the three models of the package. */
export const lettersModels = (connection: string): string =>
  `{ ${Object.entries(MODELS).map(([name, [input, output]]) => `${name}: { connection: ${connection}, model: ${name}, prices: { input: "${input}", output: "${output}" } }`).join(', ')} }`
/** The settings of the area `finance` with them. `text`: as the help desk has it, with the same service of models. */
export const lettersSettings = (text: string): string => text.replace(/^( {4}finance: )\{ main: .*$/m, `$1${lettersModels('own')}`)

export const lettersFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(LETTERS)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(LETTERS, file)))]))

export async function lettersIn(program: Program, change: Parameters<typeof installedRelease>[1] = {}, areaId = 'finance'): Promise<string> {
  const releaseId = await installedRelease(program, { files: lettersFiles(), models: Object.fromEntries(Object.keys(MODELS).map((name) => [name, name])), ...change }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

/** Each model says its own name: one that has written an answer does not judge it. */
export function lettersWorld(): HelpdeskWorld {
  const world = new HelpdeskWorld()
  world.versionOf = (model) => model
  return world
}

const POINTS = 5
/** "worth 3 of 5" in a text says how good it is: for a judge which of its points hold, and for the order of a list its points. */
const worth = (text: string): number => Number(/worth (\d) of 5/.exec(text)?.[1] ?? 0)
/** "93 % order, 5 % question" in a letter says how sure the model is. */
export const lettersSay: MadeUpScores = {
  classOf: (letter, titles) => Object.fromEntries(titles.map((title) => [title, Number(new RegExp(`(\\d+) % ${title}`, 'i').exec(letter)?.[1] ?? 0)])),
  pointsOf: (entry) => worth(entry) * 20,
  judge: (answer) => Array.from({ length: POINTS }, (_, n) => n < worth(answer)),
}

/** The model of the package. `writes`: what the agent answers, from everything that it was given. */
export const lettersModel = (writes: (given: string) => string | Promise<string>, says: MadeUpScores = lettersSay): HelpdeskWorld['script'] => async ({ asked }) =>
  scoreReply({ messages: [{ role: 'user', text: asked[0]! }] }, says) ?? JSON.stringify({ answer: await writes(asked.join('\n')) })
