/**
 * Secrets in Google Secret Manager. Read on 30 December 2026:
 * - the newest version of a secret: https://docs.cloud.google.com/secret-manager/docs/access-secret-version
 * - a further version: https://docs.cloud.google.com/secret-manager/docs/add-secret-version
 * - secrets that stay in one region: https://docs.cloud.google.com/secret-manager/regional-secrets/access-secret-version-rs
 */
import type { Fetch } from '../http/index.ts'
import { googleAccess, GoogleAccessProblem } from '../models/google-access.ts'
import type { SecretSource } from './local.ts'
import { type GoogleSettings, splitReference } from './places.ts'
import { type Answer, ask, ASK_WITHIN_MS, inside, jsonOf, type KeyService } from './service.ts'
import { fieldOf, SecretUnreadable, textOfSecret, withField } from './unreadable.ts'
import { readOwn } from './vault.ts'

const SERVICE = 'Google Secret Manager'

export function googleService({ project, location, address, access }: GoogleSettings, { fetch, own, now, env }: { fetch: Fetch; own: SecretSource; now: () => Date; env?: Record<string, string | undefined> }): KeyService {
  const host = address ?? `https://secretmanager.${location === undefined ? '' : `${location}.rep.`}googleapis.com`
  const parent = `${host}/v1/projects/${encodeURIComponent(project)}${location === undefined ? '' : `/locations/${location}`}/secrets`
  const tokens = googleAccess({ fetch, clock: { now, machineNow: now }, ...(env && { env }) })

  async function token(refused: string | null): Promise<string> {
    const account = access === 'machine' ? null : await readOwn(own, access.serviceAccount)
    try {
      return await tokens.token(account, AbortSignal.timeout(ASK_WITHIN_MS), { refused })
    } catch (error) {
      if (!(error instanceof GoogleAccessProblem)) throw new SecretUnreadable('away', `The sign-in of Google did not answer within ${ASK_WITHIN_MS / 1000} seconds.`)
      const isAway = error.status === null || error.status >= 500 || error.status === 429
      throw new SecretUnreadable(isAway ? 'away' : 'not_allowed', `${error.message}${isAway ? '' : ' Look at "secrets.google.access" in the settings.'}`)
    }
  }

  async function call(path: string, init: { method: string; body?: string }, signal?: AbortSignal): Promise<Answer> {
    const send = (bearer: string) => ask(fetch, SERVICE, `${parent}/${path}`, { ...init, headers: { accept: 'application/json', authorization: `Bearer ${bearer}`, ...(init.body !== undefined && { 'content-type': 'application/json' }) } }, signal)
    const first = await token(null)
    const answer = await send(first)
    return answer.status === 401 ? send(await token(first)) : answer
  }

  /** The newest version that is switched on, as it lies there. */
  async function newest(name: string, signal?: AbortSignal): Promise<string> {
    const place = `"${name}" in ${SERVICE}`
    const { status, body } = await call(`${encodeURIComponent(name)}/versions/latest:access`, { method: 'GET' }, signal)
    if (status === 401) throw new SecretUnreadable('not_allowed', `${SERVICE} does not accept the identity of the Runtime.`)
    if (status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime read "${name}". It needs the role "Secret Manager Secret Accessor" there.`)
    if (status === 404) throw new SecretUnreadable('not_there', `There is no "${name}" in ${SERVICE}, or it has no version yet.`)
    // the newest version is switched off or destroyed
    if (status === 400 && inside(body, 'error', 'status') === 'FAILED_PRECONDITION') throw new SecretUnreadable('not_there', `The newest version of ${place} is switched off or destroyed.`)
    if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} refused to give "${name}" (HTTP ${status}).`)
    const data = inside(body, 'payload', 'data')
    if (typeof data !== 'string') throw new SecretUnreadable('not_usable', `${place} has no value.`)
    const bytes = Buffer.from(data, 'base64')
    const sum = inside(body, 'payload', 'dataCrc32c')
    if (sum !== undefined && String(sum) !== String(crc32c(bytes))) throw new SecretUnreadable('away', `${SERVICE} gave "${name}" with a mistake on its way.`)
    return textOfSecret(bytes, place)
  }

  return {
    async read(reference, signal) {
      const { path, field } = splitReference(reference)
      const text = await newest(path, signal)
      return field === null ? text : fieldOf(jsonOf(text), field, `"${path}" in ${SERVICE}`)
    },
    async write(reference, value, signal) {
      const { path, field } = splitReference(reference)
      const text = field === null ? value : withField(jsonOf(await newest(path, signal)), field, value, `"${path}" in ${SERVICE}`)
      const bytes = Buffer.from(text)
      const { status } = await call(`${encodeURIComponent(path)}:addVersion`, { method: 'POST', body: JSON.stringify({ payload: { data: bytes.toString('base64'), dataCrc32c: String(crc32c(bytes)) } }) }, signal)
      if (status === 401 || status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime write "${path}". It needs the role "Secret Manager Secret Version Adder" there.`)
      if (status === 404) throw new SecretUnreadable('not_there', `There is no "${path}" in ${SERVICE}.`)
      if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} took no new value for "${path}" (HTTP ${status}).`)
    },
  }
}

const TABLE = Uint32Array.from({ length: 256 }, (_, start) => {
  let rest = start
  for (let bit = 0; bit < 8; bit++) rest = rest & 1 ? (rest >>> 1) ^ 0x82f63b78 : rest >>> 1
  return rest
})
/** The sum that Google writes beside a value, so that both sides notice a byte that has changed on its way (CRC-32C). */
export function crc32c(bytes: Uint8Array): number {
  let sum = 0xffffffff
  for (const byte of bytes) sum = TABLE[(sum ^ byte) & 0xff]! ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}
