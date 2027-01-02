/** Every request of a run as a table for a spreadsheet (SCN-6): when, what, why, and what became of it. The platform gives them in parts, and the file holds them all. */
import type { TFunction } from 'i18next'
import type { AttackTestRequest } from '@nexgile/platform-client'
import { csvFile, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { browserTimeZone } from '../../format'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import type { AttackTestsClient } from './use-attack-tests'

/** Why the gateway let a request not through (`RefusedReason` of apps/platform-api/src/security/attack-tests/gateway.ts). */
export const NOT_SENT_KEYS: Readonly<Record<string, string>> = {
  stopped: 'web.attackTests.requests.not.stopped',
  not_in_agreement: 'web.attackTests.requests.not.not_in_agreement',
  cloud_metadata: 'web.attackTests.requests.not.cloud_metadata',
  internal_address: 'web.attackTests.requests.not.internal_address',
  rate_limited: 'web.attackTests.requests.not.rate_limited',
  resolve_failed: 'web.attackTests.requests.not.resolve_failed',
  harmful_action: 'web.attackTests.requests.not.harmful_action',
}
const COLUMN_KEYS = [
  'web.attackTests.requests.column.at', 'web.attackTests.requests.column.method', 'web.attackTests.requests.column.address', 'web.attackTests.requests.column.why',
  'web.attackTests.requests.column.sent', 'web.attackTests.requests.column.refused', 'web.attackTests.requests.column.answer',
] as const

export function requestRows(t: TFunction, requests: readonly AttackTestRequest[], timeZone: string = browserTimeZone() ?? 'UTC'): string[][] {
  const time = csvTimes(timeZone)
  const wordsOf = (why: string | null): string => (why === null ? '' : NOT_SENT_KEYS[why] ? t(NOT_SENT_KEYS[why]) : why)
  return [
    COLUMN_KEYS.map((key) => (key === 'web.attackTests.requests.column.at' ? csvTimeHead(t(key), timeZone) : t(key))),
    ...requests.map(({ at, method, host, path, purpose, allowed, refused, status }) => [
      time(at), method, `https://${host}${path}`, purpose, t(allowed ? 'web.attackTests.requests.sent' : 'web.attackTests.requests.notSent'), wordsOf(refused), status === null ? '' : String(status),
    ]),
  ]
}

export async function requestFile(client: AttackTestsClient, orgId: string, runId: string, t: TFunction): Promise<Blob> {
  const requests: AttackTestRequest[] = []
  let cursor: string | null = null
  do {
    const part: { items: readonly AttackTestRequest[]; nextCursor: string | null } = await client.call('attackTests.requests', { params: { orgId, runId }, query: { ...(cursor && { cursor }) } })
    requests.push(...part.items)
    cursor = part.nextCursor
  } while (cursor)
  return new Blob([csvFile(requestRows(t, requests), spreadsheetSeparator())], { type: 'text/csv;charset=utf-8' })
}
