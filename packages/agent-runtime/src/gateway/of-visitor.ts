/**
 * What stands between a tool and a person without an account (#2177, docs/agents/public-agents.md). The check of a package has looked at the same
 * before the release; here it holds once more for each read:
 *
 * - such an agent has no tool but those that its package names for everybody,
 * - an answer about a person goes no further, not to the model and not into the record of what was seen, until the visitor has proven that they
 *   are this person. Whether the system knows such a thing at all is told to nobody: with nothing found, the words are the same.
 */
import { isPublicTool, proofOf, type PublicAgent, type PublicProof, valueAt } from '@nexgile/agent-spec/public-agents'
import type { ActionRequest, Json, RunScope } from '../contracts/index.ts'
import type { RunFacts, VisitorDesk, VisitorOfAgent } from './parts.ts'
import { Refused } from './refused.ts'

/** For the model: what it may say while the proof is missing. */
const ASKED: Record<'email' | 'number', string> = {
  email:
    'This is about a person, so it is shown only to them. If there is such an entry, a code was sent to the email address that stands in it, and the window of the visitor has a field for the code. ' +
    'Say that you can look it up as soon as the code is typed in there, and nothing else about it: you do not know whether there is such an entry. Do not ask for the code in the talk, and do not call this tool again before the visitor writes.',
  number:
    'This is about a person, so it is shown only to them. The window of the visitor has a field for a number that only this person and the company know. Say that you can look it up as soon as it is typed in there, ' +
    'and nothing else about it: you do not know whether there is such an entry. Do not ask for the number in the talk, and do not call this tool again before the visitor writes.',
}
const NOBODY = 'This is about a person, so it is shown only to a visitor who has proven who they are, in the window or on the page of this agent. Nobody can do that here.'
/** What a system says when it fails can hold words about a person. */
export const SILENT = 'The system gave no answer now, so nothing is known. Say that it does not work at the moment.'

export interface VisitorGate {
  /** Undefined: everybody may see what this tool gives. */
  proof: PublicProof | undefined
  /** Throws unless the visitor has proven that they are whom `output` is about. Undefined: there is no such thing. */
  holds(output: Json | undefined): Promise<void>
  noteRead(output: Json): Promise<void>
}

export interface Asks {
  request: Pick<ActionRequest, 'tool'> & { scope: RunScope }
  run: Pick<RunFacts, 'isTry'>
  isTest: boolean
  visitors: VisitorDesk | undefined
}

/** Throws for a tool that is not for everybody. Null: no visitor waits for this read. */
export async function gateOfVisitor(open: PublicAgent, { request: { tool: { kind, id }, scope }, run, isTest, visitors }: Asks): Promise<VisitorGate | null> {
  const tool = `${kind}:${id}`
  assertPublic(open, tool)
  const proof = proofOf(open, tool)
  const visitor: VisitorOfAgent | null = run.isTry ? null : ((await visitors?.of(scope)) ?? null)
  if (visitor === null) {
    // whoever tries a draft or tests the package sees the made-up data that they have given it
    if (proof && !run.isTry && !isTest) throw new Refused('needs_proof', NOBODY)
    return null
  }
  const { areaId } = scope
  return {
    proof,
    async holds(output) {
      if (!proof) return
      const value = output === undefined ? undefined : valueAt(output, (proof.email ?? proof.number)!)
      if (!(await visitors!.hasProven(visitor, { areaId, tool, proof, value }))) throw new Refused('needs_proof', ASKED[proof.email === undefined ? 'number' : 'email'], { tool, visitor: visitor.id })
    },
    noteRead: (output) => visitors!.noteRead(visitor, { areaId, isNothing: isNothing(output) }),
  }
}

export function assertPublic(open: PublicAgent, tool: string): void {
  if (!isPublicTool(open, tool)) throw new Refused('not_named', `There is no tool "${tool}" for you: the package does not name it for people without an account.`)
}

/** No row, or lists with nothing in them. */
export function isNothing(output: Json): boolean {
  if (output === null) return true
  if (Array.isArray(output)) return output.length === 0
  if (typeof output !== 'object') return false
  const lists = Object.values(output).filter((one) => Array.isArray(one))
  return lists.length > 0 && lists.every((one) => one.length === 0)
}
