/** QAL-1: a run in the cloud without an AI provider is told of before the press. The way through the form is in `specs-run-without-workspace.e2e.ts`. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { MySetupHandover } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import { HandedOrg } from '../../../shell/OrgRoute'
import { en, render, textOf } from '../../__tests__/fixtures'
import { mustConnectFirst, RunNeedsModel, type RunModel } from '../run-model'

const ORG = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme', orgName: 'Acme', step: 'git' } as unknown as MySetupHandover
const MISSING = { helper: 'Olivia Owner', isFirst: false }
const model = (over: Partial<RunModel> = {}): RunModel => ({ missing: MISSING, isConnected: false, onConnected: () => undefined, ...over })
const said = (workspaceId: string, over: Partial<RunModel> = {}) => render(<HandedOrg handover={ORG}><RunNeedsModel model={model(over)} workspaceId={workspaceId} /></HandedOrg>)

const before = flagsStore.isSetOn
beforeEach(() => { flagsStore.isSetOn = () => true })
afterEach(() => void (flagsStore.isSetOn = before))

describe('the button waits only where the run would find no model for certain', () => {
  test('a workspace that is made for the run has no key', () => {
    expect(mustConnectFirst(model(), '')).toBe(true)
    expect(mustConnectFirst(model({ isConnected: true }), '')).toBe(false)
  })
  test('one that is there may have a key of its own; and nothing waits while it is not known', () => {
    expect(mustConnectFirst(model(), 'w1')).toBe(false)
    expect(mustConnectFirst(model({ missing: null }), '')).toBe(false)
    expect(mustConnectFirst(model(), undefined)).toBe(false)
  })
})

describe('what it says to who may connect one', () => {
  test('the sentence and the button; with a workspace that is there also that its own key counts', () => {
    expect(textOf(said(''))).toBe(`${en('specs.agent.missing.none')} ${en('specs.agent.missing.connect')}`)
    expect(textOf(said('w1'))).toBe(`${en('specs.agent.missing.none')} ${en('specs.agent.missing.connect')} ${en('specs.cloudRun.dialog.ownKey')}`)
  })
  test('nothing while there is a model, or outside an organisation', () => {
    expect(said('', { missing: null })).toBe('')
    expect(render(<RunNeedsModel model={model()} workspaceId="" />)).toBe('')
  })
})
