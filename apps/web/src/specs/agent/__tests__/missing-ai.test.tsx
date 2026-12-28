/** QAL-1: a refusal for want of an AI connection. Who reads the button and who the old sentence, and what each state says. The way through the form is in `specs-agent-setup.e2e.ts`. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { MySetupHandover } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import { HandedOrg } from '../../../shell/OrgRoute'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SpecsProblemNotice } from '../../components/parts'
import AgentMissesAi from '../AgentMissesAi'
import { mayConnect, missingAiOf, OrConnectAi } from '../missing-ai'
import { agentProblem, NOT_READY_PROBLEMS } from '../model'
import { createReadinessStore, readinessChanged, readinessStoreFor } from '../readiness'

const ORG = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme' }
const quiet = { call: () => new Promise<never>(() => undefined) } as never
const refused = (reason?: string) => Object.assign(new Error('no'), { code: 'agent_not_ready', status: 409, details: { reason } })
/** The page of an organisation whose administrator the person is. */
const asAdmin = (node: JSX.Element) => render(<HandedOrg handover={{ ...ORG, orgName: 'Acme', step: 'git' } as unknown as MySetupHandover}>{node}</HandedOrg>)

const before = flagsStore.isSetOn
let isNew = true
beforeEach(() => { isNew = true; flagsStore.isSetOn = () => isNew })
afterEach(() => void (flagsStore.isSetOn = before))

describe('which refusals are about it, and whose they are to repair', () => {
  test('the three that a connection repairs; not that guests work without the agent, and no other', () => {
    expect(missingAiOf(agentProblem(refused('no_default_connection')).key)).toBe('none')
    expect(missingAiOf(agentProblem(refused()).key)).toBe('none')
    expect(missingAiOf(agentProblem(refused('connection_not_shared')).key)).toBe('notShared')
    expect(missingAiOf(agentProblem(refused('connection_failing')).key)).toBe('failing')
    expect([...NOT_READY_PROBLEMS].filter((key) => missingAiOf(key) === null)).toEqual(['specs.agent.errors.guestsOff'])
    for (const key of ['web.common.unexpected', 'toString', '']) expect(missingAiOf(key)).toBeNull()
  })

  test('owners and admins, never a guest', () => {
    expect((['owner', 'admin', 'editor', 'viewer'] as const).filter((role) => mayConnect({ role }))).toEqual(['owner', 'admin'])
    expect(mayConnect({ role: 'admin', guest: true })).toBe(false)
  })

  const sentence = en('specs.agent.errors.agentNotReady')
  const page = <SpecsProblemNotice problem={{ key: 'specs.agent.errors.agentNotReady' }} />

  test('the old sentence outside an organisation and on the screens of before, and never beside the new words', () => {
    expect(textOf(render(page))).toContain(sentence)
    expect(textOf(asAdmin(page))).not.toContain(sentence)
    isNew = false
    expect(textOf(asAdmin(page))).toContain(sentence)
  })

  test('every other refusal keeps its sentence, for an administrator too', () => {
    expect(textOf(asAdmin(<OrConnectAi problem={{ key: 'specs.agent.errors.guestsOff' }}>as it was</OrConnectAi>))).toBe('as it was')
  })
})

describe('what it says', () => {
  const said = (missing: 'none' | 'failing' | 'notShared') => render(<AgentMissesAi org={ORG} missing={missing} client={quiet} />)

  test('none yet: one button that connects one right there, and nobody is sent to an owner', () => {
    const markup = said('none')
    expect(textOf(markup)).toBe(`${en('specs.agent.missing.none')} ${en('specs.agent.missing.connect')}`)
    expect(markup).toContain('data-ai-connect')
    expect(markup).not.toContain('href=')
  })

  test('one that fails or is not shared is repaired in the AI settings of this organisation', () => {
    for (const missing of ['failing', 'notShared'] as const) {
      const markup = said(missing)
      expect(textOf(markup)).toBe(`${en(`specs.agent.missing.${missing}`)} ${en('specs.agent.setup.openSettings')}`)
      expect(markup).toContain('href="/o/acme/settings/ai"')
      expect(markup).not.toContain('data-ai-connect')
    }
  })
})

test('after one was connected every project that was asked about on this page is asked again, and no other', async () => {
  const asked: string[] = []
  const client = { call: async (_: string, { params }: { params: { projectId: string } }) => { asked.push(params.projectId); return { ready: true } } } as never
  await readinessStoreFor(client, 'o1', 'p1').load()
  readinessStoreFor(client, 'o1', 'p2')
  createReadinessStore(client, 'o1', 'p3')
  readinessChanged(client)
  await Promise.resolve()
  expect(asked).toEqual(['p1', 'p1'])
  expect(() => readinessChanged(quiet)).not.toThrow()
})
