/** What the pages read of the check of public code (SCN-7). */
import type { PlatformClient, PublicCodeCheck, PublicCodeOverview } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { useRows, type Rows } from '../use-rows'
import { filterOf, type AskedChecks } from './asked'

export type PublicCodeClient = Pick<PlatformClient, 'call' | 'download'>

export const useOverview = (client: Pick<PlatformClient, 'call'>, orgId: string | null): Read<PublicCodeOverview> =>
  useAnswer(orgId, (signal) => client.call('publicCode.overview', { params: { orgId: orgId! } }, { signal }))

export const useChecks = (client: Pick<PlatformClient, 'call'>, orgId: string, asked: AskedChecks): Rows<PublicCodeCheck> =>
  useRows(JSON.stringify([orgId, asked]), (query, signal) => client.call('publicCode.checks', { params: { orgId }, query: { ...query, ...filterOf(asked) } }, { signal }), ({ id }) => id)
