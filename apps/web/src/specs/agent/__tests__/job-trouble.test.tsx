/** QAL: below work of the agent that stopped with an error, what the provider of the connection said about that time, for whoever can repair it. In the running app: `specs-ai-trouble.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { AgentReadiness, MySetupHandover } from '@nexgile/platform-client'
import { HandedOrg } from '../../../shell/OrgRoute'
import { en, render, textOf } from '../../__tests__/fixtures'
import { isUnexplained, JobTrouble, type JobTroubleProps } from '../JobTrouble'
import { readinessStoreFor } from '../readiness'

const ORG = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme' }
const PROJECT = '01890000-0000-7000-8000-000000000002'
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()

async function shown(readiness: Partial<AgentReadiness>, props: Partial<JobTroubleProps> = {}, step: MySetupHandover['step'] | null = 'git'): Promise<string> {
  const client = { call: async () => ({ ready: true, reason: null, canFix: true, connection: null, ...readiness }) } as never
  await readinessStoreFor(client, ORG.orgId, PROJECT).load()
  const node = <JobTrouble projectId={PROJECT} errorCode="turn_failed" at={minutesAgo(5)} client={client} {...props} />
  return render(step ? <HandedOrg handover={{ ...ORG, orgName: 'Acme', step } as unknown as MySetupHandover}>{node}</HandedOrg> : node)
}
const connection = (code: string, at: string) => ({ name: 'Shop', lastError: { code, at } })

describe('isUnexplained', () => {
  test('an end without a reason of its own, and no other', () => {
    expect([null, 'turn_failed'].map(isUnexplained)).toEqual([true, true])
    // the words of these say why, and a code of a newer server is not taken for the provider's fault
    for (const code of ['cost_limit', 'timeout', 'canceled', 'no_document', 'no_verdict', 'runner_unavailable', 'lost', 'agent_not_ready', 'production_address', 'something_new']) expect([code, isUnexplained(code)]).toEqual([code, false])
  })
})

describe('JobTrouble', () => {
  test('names the connection, says what its provider said, and leads to the AI settings', async () => {
    const html = await shown({ connection: connection('billing_error', minutesAgo(4)) })
    expect(textOf(html)).toContain(en('specs.agent.setup.failing', { name: 'Shop', error: en('web.settings.ai.lastErrorBilling') }))
    expect(html).toContain('href="/o/acme/settings/ai"')
  })

  test('nothing outside an organisation, for an end that says why, and when the provider said nothing at that time', async () => {
    const said = { connection: connection('billing_error', minutesAgo(4)) }
    expect(await shown(said, {}, null)).toBe('')
    expect(await shown(said, { errorCode: 'cost_limit' })).toBe('')
    expect(await shown({ connection: { name: 'Shop', lastError: null } })).toBe('')
    expect(await shown({ connection: connection('billing_error', minutesAgo(60)) })).toBe('')
    expect(await shown({ ...said, canFix: false })).toBe('')
  })

  test('work whose time nobody says ended just now', async () => {
    expect(await shown({ connection: connection('service_error', minutesAgo(2)) }, { at: null })).toContain('data-connection-trouble')
    expect(await shown({ connection: connection('service_error', minutesAgo(40)) }, { at: null })).toBe('')
  })

  test('a connection that stops the agent is said here, except where the setup card says it', async () => {
    const stopped = { ready: false, reason: 'connection_failing' as const, connection: connection('invalid_api_key', minutesAgo(4)) }
    expect(textOf(await shown(stopped))).toContain(en('web.settings.ai.lastErrorInvalidApiKey'))
    expect(await shown(stopped, { hasCard: true })).toBe('')
    // a problem that does not stop the agent has no card
    expect(await shown({ connection: connection('billing_error', minutesAgo(4)) }, { hasCard: true })).toContain('data-connection-trouble')
  })
})
