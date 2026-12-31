/**
 * The answers of a good model for the tests of the ready projects for one industry (LIB-4): `ready-says/<project>.yaml` has them by the test and the agent. For `ready.integration.ts`, and for the
 * Runtime of the walk through the library of Studio (`library-runtime-program.ts`).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { ReadyId } from '@nexgile/agent-spec/app-store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { parse, stringify } from 'yaml'
import type { Script, ToolCall } from './scripted-model.ts'

/** `asks`: the tools that it uses before it answers. A list: one answer for each of several items, and `when_reads` is a part of what it reads. */
interface Said { asks?: ToolCall[]; when_reads?: string; [field: string]: unknown }
export type Says = Record<string, Record<string, Said | Said[]>>

const stringsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [])
/** Which test an agent works for: the one of which it reads the longest texts that no other test has, unless the agent says the same there, those of the agents before it among them. A test
 * of the agent alone: the one with exactly this input. Where nothing of any test stands in it, it is the test that has no texts of its own. */
export function sayingWhatAGoodModelSays(pkg: AgentPackage, says: Says): Script {
  const agents = Object.values(pkg.agents)
  const textsOf = (id: string, but: string): string[] => [...new Set([...stringsIn([pkg.tests[id]!.input, pkg.tests[id]!.start]), ...Object.entries(says[id]!).flatMap(([agent, said]) => (agent === but ? [] : stringsIn(said)))])].filter((text) => text.length > 3)
  const byAgent = new Map(agents.map(({ id: agent }) => {
    const tests = Object.keys(says).filter((id) => says[id]![agent]).map((id) => ({ id, texts: textsOf(id, agent), all: [says[id]![agent]!].flat() }))
    return [agent, tests.map(({ texts, ...one }) => ({ ...one, own: texts.filter((text) => !tests.some(({ texts: others, all }) => others.includes(text) && !isDeepStrictEqual(all, one.all))) }))]
  }))
  return ({ system, input, answers }) => {
    // (what an agent always knows stands before its role)
    const agent = agents.find(({ role, instructions }) => system.includes(role.trim()) && system.includes(instructions.trim()))
    if (!agent) throw new Error(`Nobody does this work: ${system.slice(0, 200)}`)
    const read = stringsIn(input).join('\n')
    const alone = Object.values(pkg.tests).find((one) => one.agent === agent.id && isDeepStrictEqual(one.input, input))
    const fits = byAgent.get(agent.id)!.filter(({ id }) => (alone ? id === alone.id : pkg.tests[id]!.agent === undefined)).flatMap(({ id, own, all }) => {
      const much = own.filter((text) => read.includes(text)).join('').length
      const isBare = own.length === 0
      return all.flatMap((said) => (said.when_reads === undefined ? [{ id, said, much, isBare }] : read.includes(said.when_reads) ? [{ id, said, much: much + said.when_reads.length, isBare }] : []))
    })
    const most = Math.max(0, ...fits.map(({ much }) => much))
    const best = fits.filter(({ much, isBare }) => much === most && (much > 0 || isBare || alone !== undefined))
    if (best.length === 0 || best.some(({ said }) => !isDeepStrictEqual(said, best[0]!.said))) throw new Error(`${pkg.manifest.name}, ${agent.id}: ${best.length} answers fit: ${best.map(({ id }) => id).join(', ')}. It reads: ${read.slice(0, 300)}`)
    const { asks = [], when_reads: _, ...answer } = best[0]!.said
    return answers.length < asks.length ? asks[answers.length]! : { says: answer as JsonObject }
  }
}

export const saysOf = (id: ReadyId): Says => parse(readFileSync(join(import.meta.dirname, 'ready-says', `${id}.yaml`), 'utf8')) as Says

/**
 * Tests in which an agent of a ready project makes a mistake, such as a letter with a wrong day, and the program of the project notices it: `ready-wrong/<project>.yaml`. A good model
 * makes none of these mistakes, so with a real model such a test can never pass, and nobody could release the project with it.
 */
export function mistakesOf(id: ReadyId): { files: Array<[path: string, bytes: Uint8Array]>; says: Says } {
  const path = join(import.meta.dirname, 'ready-wrong', `${id}.yaml`)
  const mistakes = existsSync(path) ? Object.entries(parse(readFileSync(path, 'utf8')) as Record<string, { test: JsonObject; says: Says[string] }>) : []
  return {
    files: mistakes.map(([test, one]) => [`tests/${test}.yaml`, new TextEncoder().encode(stringify({ id: test, ...one.test }))]),
    says: Object.fromEntries(mistakes.map(([test, one]) => [test, one.says])),
  }
}
