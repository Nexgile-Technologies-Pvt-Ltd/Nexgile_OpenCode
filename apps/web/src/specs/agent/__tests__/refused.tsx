/** For the unit tests of pages on which the agent's work can end with an error: the page as an owner reads it, while the provider of the organisation's AI connection says that its account has no credit. */
import { spyOn } from 'bun:test'
import type { ReactNode } from 'react'
import type { MySetupHandover } from '@nexgile/platform-client'
import { HandedOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { render } from '../../__tests__/fixtures'
import { readinessStoreFor } from '../readiness'

export const REFUSED_PROJECT = '01890000-0000-7000-8000-0000000000a2'
const ORG = { orgId: '01890000-0000-7000-8000-0000000000a1', orgName: 'Acme', slug: 'acme', step: 'git' }

export const minutesAgo = (n: number): string => new Date(Date.now() - n * 60_000).toISOString()

/** The provider refused a minute ago. */
export async function renderRefused(node: ReactNode): Promise<string> {
  const call = spyOn(platform, 'call').mockImplementation((async () => ({ ready: true, reason: null, canFix: true, connection: { name: 'Shop', lastError: { code: 'billing_error', at: minutesAgo(1) } } })) as never)
  try {
    await readinessStoreFor(platform, ORG.orgId, REFUSED_PROJECT).load()
  } finally {
    call.mockRestore()
  }
  return render(<HandedOrg handover={ORG as unknown as MySetupHandover}>{node}</HandedOrg>)
}

/** How often the page says it: once is enough, however much work ended. */
export const refusals = (html: string): number => html.match(/data-connection-trouble=""/g)?.length ?? 0
