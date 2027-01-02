/**
 * The signed answer of the platform with the sets of rules of this workspace (CTL-6): whether it is genuine, for this workspace, and what of it this version of
 * the runner knows. How old it is, is for the caller to judge: one from yesterday is still genuine.
 */
import { decodeJwt, jwtVerify, type JWTPayload } from 'jose'
import { MessageRuleWhat } from '@nexgile/platform-client/schemas/message-rules'
import { PluginRulesToHold } from '@nexgile/platform-client/schemas/org-plugins'
import { HeldSetRules, RULES_ANSWER_TYPE, RulesAnswer, rulesAudience, type RunnerRulesHeld } from '@nexgile/platform-client/internal'
import { HELD_KINDS, type HeldRules } from '@nexgile/shared/rule-sets/join'
import { z } from 'zod'
import type { JwksCache } from '../jwks.ts'
import type { RuleHere } from '../message-rules/protocol.ts'

/** The answer is not taken over, and the platform hears why. */
export class AnswerRefused extends Error {
  constructor(readonly refusal: NonNullable<RunnerRulesHeld['refused']>) {
    super(refusal)
  }
}

/** The rules for messages (CTL-13), as this version can look for them. */
export interface GenuineMessages {
  rules: Array<RuleHere & { /** By its place in `sets`; null: for everybody. */ set: number | null }>
  contact: string
  exceptions: string[]
  excerpts: boolean
  /** There is a rule among them that this version does not know. */
  isPart: boolean
}

export interface GenuineAnswer extends Omit<RulesAnswer, 'sets' | 'messages' | 'plugins'> {
  sets: Array<{ id: string; name: string; rules: HeldRules }>
  /** Null: messages are not looked at in this organisation. */
  messages: GenuineMessages | null
  /** CTL-14. Null: the organisation says nothing about plugins. `unknown`: it says it in a way that this version cannot read, so none is used. */
  plugins: PluginRulesToHold | 'unknown' | null
  /** Kinds of rules, or ways to say one, that this version does not know. */
  unknown: string[]
}

/** What it is around the rules themselves, which a newer platform may say in ways that this version does not know. */
const Answer = RulesAnswer.extend({ sets: z.array(RulesAnswer.shape.sets.element.extend({ rules: z.record(z.string(), z.unknown()) })), plugins: z.unknown().optional() })
const isKind = (kind: string): kind is (typeof HELD_KINDS)[number] => (HELD_KINDS as readonly string[]).includes(kind)

export interface AnswerContext {
  keys: Pick<JwksCache, 'keySet' | 'refetchForUnknownKid'>
  issuer: string
  workspaceId: string
}

/** Null: the platform's keys are not here now, so nothing can be said about it. */
export async function readAnswer(signed: string, { keys, issuer, workspaceId }: AnswerContext): Promise<GenuineAnswer | null> {
  let payload: JWTPayload
  try {
    const { iat } = decodeJwt(signed)
    const verify = async (set: NonNullable<Awaited<ReturnType<JwksCache['keySet']>>>) => (await jwtVerify(signed, set, {
      algorithms: ['EdDSA'], typ: RULES_ANSWER_TYPE, issuer, audience: rulesAudience(workspaceId), requiredClaims: ['iat', 'exp'], currentDate: new Date((iat ?? 0) * 1000),
    })).payload
    const set = await keys.keySet()
    if (!set) return null
    payload = await verify(set).catch(async (error: unknown) => {
      // A key that is not known: the platform may have a new one
      const next = codeOf(error) === 'ERR_JWKS_NO_MATCHING_KEY' ? await keys.refetchForUnknownKid() : null
      if (!next) throw error
      return verify(next)
    })
  } catch (error) {
    throw new AnswerRefused(codeOf(error) === 'ERR_JWT_CLAIM_VALIDATION_FAILED' && (error as { claim?: string }).claim === 'aud' ? 'other_workspace' : 'changed')
  }
  const answer = Answer.safeParse(payload)
  if (!answer.success) throw new AnswerRefused('changed')
  if (answer.data.ws !== workspaceId) throw new AnswerRefused('other_workspace')
  const unknown = new Set<string>()
  const sets = answer.data.sets.map(({ id, name, rules }) => {
    const known: Record<string, unknown> = {}
    for (const [kind, value] of Object.entries(rules)) {
      const read = isKind(kind) ? HeldSetRules.shape[kind].safeParse(value) : null
      if (!read?.success) unknown.add(kind)
      else if (read.data !== undefined) known[kind] = read.data
    }
    return { id, name, rules: known as HeldRules }
  })
  const plugins = answer.data.plugins === undefined ? null : PluginRulesToHold.safeParse(answer.data.plugins)
  if (plugins && !plugins.success) unknown.add('plugins')
  return { ...answer.data, sets, plugins: plugins && (plugins.data ?? 'unknown'), messages: answer.data.messages ? messagesIn(answer.data.messages) : null, unknown: [...unknown].sort() }
}

/** The address of a service is not in the answer: the platform asks it. */
const ASKED_BY_THE_PLATFORM = 'https://platform.invalid'

function messagesIn({ rules, ...rest }: NonNullable<RulesAnswer['messages']>): GenuineMessages {
  const known = rules.flatMap(({ id, name, set, what, then }) => {
    const read = MessageRuleWhat.safeParse(what.kind === 'service' ? { ...what, url: ASKED_BY_THE_PLATFORM } : what)
    return read.success ? [{ id, name, set, what: read.data, then }] : []
  })
  return { ...rest, rules: known, isPart: known.length < rules.length }
}

const codeOf = (error: unknown) => (error as { code?: string } | null)?.code
