/** QAL: below a run that ended on an error: whether the AI connection was the reason, and who reads which way to repair it. */
import { describe, expect, test } from 'bun:test'
import type { AgentReadiness, CloudRun } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { readinessStoreFor, type ReadinessClient } from '../../../agent/readiness'
import { flagsStore } from '../../../../shell/flags'
import { OrgRoute } from '../../../../shell/OrgRoute'
import type { SessionStore } from '../../../../shell/session'
import { endedOnError, RunAiTrouble, runRefusalKey } from '../RunAiTrouble'
import { before, cloudRun, step } from './fixtures'

const failed = (over: Partial<CloudRun> = {}): CloudRun =>
  cloudRun({ status: 'failed', errorCode: 'thread_failed', errorMessage: 'Its turn failed before it reported.', finishedAt: before(30), steps: [step('plan', 'failed'), step('build', 'waits')], ...over })
const answered = { steps: [step('plan', 'done'), step('build', 'failed')] }

const no = (reason: AgentReadiness['reason'], over: Partial<AgentReadiness> = {}): AgentReadiness => ({ ready: false, reason, canFix: true, connection: null, ...over })
const said = (code: string, minutes: number) => ({ name: 'Our Claude', lastError: { code, at: before(minutes) } })

describe('whether the connection ended the run', () => {
  test('no connection, or one that the workspace may not use: only while no step was done', () => {
    expect(runRefusalKey(failed(), no('no_default_connection'))).toBe('specs.agent.errors.agentNotReady')
    expect(runRefusalKey(failed(), no('connection_not_shared'))).toBe('specs.agent.errors.agentNotShared')
    // a workspace with a key of its own had its answers
    expect(runRefusalKey(failed(answered), no('no_default_connection'))).toBeNull()
    expect(runRefusalKey(failed(answered), no('connection_not_shared'))).toBeNull()
  })

  test('a connection that fails: when its provider refused it around the end of the run, also in the middle of the work', () => {
    const failing = (minutes: number) => no('connection_failing', { connection: said('invalid_api_key', minutes) })
    for (const run of [failed(), failed(answered)]) {
      expect(runRefusalKey(run, failing(35))).toBe('specs.agent.errors.agentConnectionFailing')
      expect(runRefusalKey(run, failing(10))).toBe('specs.agent.errors.agentConnectionFailing')
      // refused an hour before the run ended: that was repaired in between
      expect(runRefusalKey(run, failing(90))).toBeNull()
    }
    // an editor reads it too
    expect(runRefusalKey(failed(), { ...failing(35), canFix: false })).toBe('specs.agent.errors.agentConnectionFailing')
    expect(runRefusalKey(failed(), no('connection_failing'))).toBeNull()
  })

  test('nothing for a run that goes on, that a person stopped, that ended for a reason of its own, or while nothing is known', () => {
    for (const over of [{ status: 'running', errorCode: null }, { status: 'stopped', errorCode: 'thread_stopped' }, { errorCode: 'budget_reached' }, { errorCode: 'runner_unavailable' }, { status: 'finished', errorCode: null }] as const) {
      expect(endedOnError(failed(over))).toBe(false)
      expect(runRefusalKey(failed(over), no('no_default_connection'))).toBeNull()
    }
    expect(runRefusalKey(failed(), null)).toBeNull()
    expect(runRefusalKey(failed(), { ready: true, reason: null, canFix: true, connection: null })).toBeNull()
    for (const reason of ['feature_disabled', 'guests_off'] as const) expect(runRefusalKey(failed(), no(reason))).toBeNull()
  })
})

describe('what stands below the run', () => {
  const shown = async (role: string, run: CloudRun, readiness: AgentReadiness) => {
    const isSetOn = flagsStore.isSetOn
    flagsStore.isSetOn = () => true
    try {
      const client = { call: async () => readiness } as unknown as ReadinessClient
      await readinessStoreFor(client, 'org', run.projectId).load()
      const snapshot = { status: 'signedIn', session: { currentOrgId: 'org', memberships: [{ orgId: 'org', slug: 'acme-dev', name: 'Acme', role }] } }
      const store = { snapshot: () => snapshot, subscribe: () => () => undefined, ensureLoaded: async () => undefined } as unknown as SessionStore
      return render(<OrgRoute slug="acme-dev" store={store}><RunAiTrouble client={client} orgId="org" orgSlug="acme-dev" run={run} /></OrgRoute>)
    } finally {
      flagsStore.isSetOn = isSetOn
    }
  }

  test('an editor reads who can connect a provider; no button that would be refused', async () => {
    const html = await shown('editor', failed(), no('no_default_connection', { canFix: false }))
    expect(textOf(html)).toContain(en('specs.agent.errors.agentNotReady'))
    expect(html).not.toContain('<button')
    expect(html).not.toContain('/settings/ai')
  })

  test('a provider that is out of credit or overloaded: what it said, with the way to the settings, for who may go there', async () => {
    const billing = { ready: true, reason: null, canFix: true, connection: said('billing_error', 32) }
    const html = await shown('owner', failed(answered), billing)
    expect(textOf(html)).toContain('Our Claude')
    expect(textOf(html)).toContain(en('web.settings.ai.lastErrorBilling'))
    expect(html).toContain('href="/o/acme-dev/settings/ai"')
    expect(textOf(await shown('editor', failed(answered), { ...billing, canFix: false }))).toBe('')
    // what it said long before is no reason of this run
    expect(textOf(await shown('owner', failed(answered), { ...billing, connection: said('billing_error', 120) }))).toBe('')
  })

  test('nothing where the connection works, and nothing below a run that goes on', async () => {
    expect(await shown('owner', failed(), { ready: true, reason: null, canFix: true, connection: null })).toBe('')
    expect(await shown('owner', cloudRun(), no('no_default_connection'))).toBe('')
  })
})
