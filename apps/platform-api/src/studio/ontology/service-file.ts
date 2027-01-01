/**
 * Reads the file of a service at an address (CNX-12), because a page of the browser may not ask other hosts. The text goes to the page, which
 * reads it with the same code as the command. Nothing of it is kept here, and the record names only the host.
 *
 * It asks only hosts of the internet, over https and without a sign-in (`http/safe-fetch.ts`): a file inside a network, or one that wants a
 * key, is chosen as a file. The call runs outside a transaction, because a host can take its time.
 */
import type { Db } from '@nexgile/db'
import { keyInAddress, textOfFile } from '@nexgile/agent-ontology/from-openapi'
import { STUDIO_MAP_LIMITS as L, type StudioServiceFile, type StudioServiceFileProblem, type StudioServiceFileRefusal } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeFetchReason, type SafeResponse } from '../../http/safe-fetch.ts'
import { openProject, type StudioEnv } from '../projects/service.ts'
import { record, type MapActor } from './service.ts'

/** How a host is looked up and asked. Tests and the development machine have their own. */
export type ServiceFileRules = Pick<SafeFetchOptions, 'resolve' | 'fetch' | 'timeoutMs'>

export interface ServiceFileEnv extends StudioEnv {
  db: Pick<Db, 'withOrg'>
  rules: ServiceFileRules
}

/** Many a file moved once, and some addresses are short ones that point to the long one. */
const MOST_HOPS = 4

const REASONS: Readonly<Record<SafeFetchReason, StudioServiceFileRefusal>> = {
  scheme: 'not_https', userinfo: 'key_in_address', invalid_url: 'no_address', host_not_allowed: 'inside', address_blocked: 'inside', dns_failed: 'no_such_host', timeout: 'too_slow', redirect: 'too_many_hops', too_large: 'too_large', network: 'no_answer', closed: 'no_answer',
}

/** For a developer. The page has its own sentence for each. */
const SENTENCES: Readonly<Record<StudioServiceFileRefusal, string>> = {
  no_address: 'This is no address of a file.',
  not_https: 'Only addresses that begin with https:// are read.',
  key_in_address: 'The address holds a password or a key.',
  inside: 'The host is inside a network, and Studio does not ask it.',
  no_such_host: 'There is no host with this name.',
  wants_sign_in: 'The host wants a sign-in for this file.',
  web_page: 'The address shows a web page, not a file.',
  not_there: 'There is no file at this address.',
  other_answer: 'The host did not give the file.',
  too_large: `The file is larger than ${L.serviceFileBytes / 1024 / 1024} MB.`,
  too_slow: `The host did not answer within ${L.serviceFileSeconds} seconds.`,
  too_many_hops: 'The address points to too many others.',
  no_answer: 'The host could not be reached.',
  not_text: 'What stands at this address is no text.',
}
const refuse = (reason: StudioServiceFileRefusal, status?: number): never => { throw new ApiError('conflict', SENTENCES[reason], { details: { reason, ...(status !== undefined && { status }) } satisfies StudioServiceFileProblem }) }

/** The last part of the address, as the name of the file. */
export function nameAt(address: URL): string {
  const last = address.pathname.split('/').filter((part) => part !== '').at(-1) ?? address.hostname
  try { return decodeURIComponent(last).slice(0, 200) } catch { return last.slice(0, 200) }
}

function textOfAnswer(answer: SafeResponse): string {
  const { status, headers, body } = answer
  if (status === 401 || status === 403 || status === 407) return refuse('wants_sign_in')
  if (status === 404 || status === 410) return refuse('not_there')
  if (status !== 200) return refuse('other_answer', status)
  const text = textOfFile(body)
  if (text === null) return refuse('not_text')
  // a host that wants a sign-in often shows its page for that, with a 200
  if (/^\s*</.test(text) && (/html/i.test(headers.get('content-type') ?? '') || /<(?:!doctype\s+)?html\b/i.test(text.slice(0, 2_000)))) return refuse('web_page')
  return text
}

export async function readServiceFile(env: ServiceFileEnv, actor: MapActor, orgId: string, projectId: string, typed: string, signal?: AbortSignal): Promise<StudioServiceFile> {
  const inOrg = <T>(fn: Parameters<typeof env.db.withOrg<T>>[1]) => env.db.withOrg(orgId, fn, { userId: actor.userId, name: 'studio.map.service_file' })
  await inOrg((tx) => openProject(tx, projectId))
  const address = URL.canParse(typed) ? new URL(typed) : refuse('no_address')
  if (keyInAddress(typed)) refuse('key_in_address')
  let answer: SafeResponse
  try {
    answer = await safeFetch(address, {
      out: 'addresses',
      timeoutMs: L.serviceFileSeconds * 1_000, ...env.rules, maxBytes: L.serviceFileBytes, maxRedirects: MOST_HOPS, ...(signal && { signal }),
      headers: { accept: 'application/yaml, application/json, text/yaml, text/xml, text/plain, */*;q=0.5', 'user-agent': 'nexgile-studio' },
    })
  } catch (error) {
    if (error instanceof SafeFetchError) return refuse(REASONS[error.reason])
    throw error
  }
  const text = textOfAnswer(answer)
  await inOrg((tx) => record(env, tx, actor, 'studio.map.service_file_read', projectId, { host: address.hostname.slice(0, 253), bytes: answer.body.byteLength }))
  return { name: nameAt(address), text }
}
