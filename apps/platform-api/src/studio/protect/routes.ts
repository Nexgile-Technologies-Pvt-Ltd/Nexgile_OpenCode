/** "Try it" of a step `protect` (STP-1, `STUDIO_PROTECT_ROUTES`; docs/agents/protect.md). Every key in it is made up, and nothing is kept. `studio.gaps.flw` opens it (flags/registry.ts). */
import { protectProblemsOf } from '@nexgile/agent-spec/schema'
import { asText, fieldAt, ProtectProblem, textOfFields, theirKeys, tryStep, utf8 } from '@nexgile/protect'
import { STUDIO_PROTECT_LIMITS, type STUDIO_PROTECT_ROUTES, type StudioProtectTried, type StudioProtectTry } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../projects/routes.ts'
import { openProject } from '../projects/service.ts'

export function studioProtectHandlers(deps: AppDeps): Handlers<typeof STUDIO_PROTECT_ROUTES> {
  return {
    'studio.protect.try': {
      // no connection is held while a key is made and a file is locked
      authz: { action: 'studio.package.edit', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'nothing is kept: a made-up text was locked or signed with a key that everybody can make' },
      async handle(ctx, { params: { orgId, projectId }, body }) {
        const { userId } = actorOf(ctx)
        await deps.db.withOrg(orgId, (tx) => openProject(tx, projectId), { userId, name: 'studio.protect.project' })
        return tried(body, new Date())
      },
    },
  }
}

const NOTHING = { made: null, clear: null, signed: null, signature: null, signedBy: [], keys: [] } satisfies Omit<StudioProtectTried, 'problem'>
const not = (code: string, message: string): StudioProtectTried => ({ ...NOTHING, problem: { code, message } })
/** Letters that are no base64 are left out by the reader, and the person would hear of a file that is broken. */
const bytesOf = (text: string): Uint8Array | null => {
  const bytes = Buffer.from(text, 'base64')
  return bytes.toString('base64').replace(/=+$/, '') === text.replace(/[\s=]+/g, '') ? new Uint8Array(bytes) : null
}
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

export async function tried({ step, clear, file, boundTo, isInside, theirs }: StudioProtectTry, now: Date): Promise<StudioProtectTried> {
  const [wrong] = protectProblemsOf({ ...step, value: '${input}', ...(boundTo !== null && { bound_to: boundTo }), ...(step.do === 'check' && !isInside && !step.fields && { signature: '${input}' }) })
  if (wrong) return not('step', wrong)
  const isMade = step.do === 'encrypt' || step.do === 'sign'
  if (theirs !== null && isMade) return not('step', 'Only what is decrypted or checked can come from the other side.')
  let signed: string | null = null
  if (step.fields && (step.do === 'sign' || step.do === 'check')) {
    const item = objectIn(clear)
    if (item === null) return not('no_object', 'Only fields of an object are signed here, so write one as JSON: {"iban": "DE00"}.')
    if (step.fields.every((field) => fieldAt(item, field.split('.')) === undefined)) return not('no_object', `None of the fields that are signed is in it: ${step.fields.join(', ')}.`)
    signed = textOfFields(item, step.fields)
  }
  const given = file === null ? utf8(signed ?? clear) : bytesOf(clear)
  const came = theirs === null ? null : file === null || step.do === 'check' && !isInside ? utf8(theirs) : bytesOf(theirs)
  if (given === null || (theirs !== null && came === null)) return not('file', 'The bytes of the file are not written as base64.')
  if (given.length > STUDIO_PROTECT_LIMITS.bytes) return not('too_large', `A try takes at most ${STUDIO_PROTECT_LIMITS.bytes / 1024} KB. A run takes files of the size that the area allows.`)
  const keys = await theirKeys(step)
  try {
    const { made, clear: opened, signature, signedBy } = await tryStep({ step, clear: given, file, boundTo, isInside, theirs: came }, now)
    const isFile = file !== null
    return {
      problem: null, made: isFile && (step.do === 'encrypt' || step.do === 'decrypt') ? base64(made) : asText(made) ?? base64(made), clear: opened && (isFile ? base64(opened) : asText(opened)), signed,
      signature: signature && { valid: signature.valid, problem: signature.problem }, signedBy, keys,
    }
  } catch (error) {
    if (!(error instanceof ProtectProblem)) throw error
    return { ...not(error.code, error.message), signed, keys }
  }
}

function objectIn(text: string): Record<string, never> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, never>) : null
  } catch {
    return null
  }
}
