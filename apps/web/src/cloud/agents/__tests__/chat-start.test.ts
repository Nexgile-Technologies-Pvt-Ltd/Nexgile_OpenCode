/** A chat that begins before there is a workspace (docs/cloud/home.md): the steps, one start at a time, and what a failure leaves. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace } from '@nexgile/platform-client'
import { ChatProblem, ChatStarter, type ChatRequest, type ChatStartDeps, type ChatStartState } from '../chat-start'
import { workspace } from './fixtures'

const REQUEST: ChatRequest = {
  owner: 'user/org', text: 'Compare the contracts', files: [], repository: null, settings: { size: 'small', timeZone: 'Europe/Berlin', limitUsd: 5 }, key: 'key-1',
}
const READY = workspace({ cowork: { canRun: true } } as Partial<Workspace>)

function run(over: Partial<ChatStartDeps> = {}, timeoutMs?: number) {
  const starter = new ChatStarter(timeoutMs)
  const steps: string[] = []
  const sent: string[] = []
  const ended = Promise.withResolvers<ChatStartState | null>()
  starter.subscribe(() => {
    const state = starter.getSnapshot()
    if (state) steps.push(state.problem ? 'problem' : state.href ? 'there' : state.step)
    if (!state || state.problem || state.href) ended.resolve(state)
  })
  const deps: ChatStartDeps = {
    workspace: async () => READY,
    send: async ({ request, onStep }) => {
      onStep('message')
      sent.push(request.text)
      return '/o/acme/agents/w/1?route=chat'
    },
    ...over,
  }
  return { starter, steps, sent, deps, ended: ended.promise }
}

describe('ChatStarter', () => {
  test('workspace, runner, message, and then the address of the chat', async () => {
    const { starter, steps, sent, deps, ended } = run()
    expect(starter.begin(REQUEST, deps)).toBe(true)
    expect(await ended).toMatchObject({ request: REQUEST, href: '/o/acme/agents/w/1?route=chat', problem: null })
    expect(steps).toEqual(['workspace', 'runner', 'message', 'there'])
    expect(sent).toEqual(['Compare the contracts'])
  })
  test('it says whether anybody had a chat in this workspace before, and keeps that while the workspace wakes up', async () => {
    for (const [lastActiveAt, isFirstChat] of [[null, true], ['2026-12-27T08:00:00.000Z', false]] as const) {
      const { starter, deps, ended } = run({ workspace: async () => ({ ...READY, lastActiveAt }) })
      starter.begin(REQUEST, deps)
      expect(starter.getSnapshot()!.isFirstChat).toBeUndefined()
      expect(await ended).toMatchObject({ isFirstChat, problem: null })
    }
  })
  test('one start at a time, and none without words', async () => {
    const { starter, sent, deps, ended } = run()
    expect(starter.begin({ ...REQUEST, text: '  \n' }, deps)).toBe(false)
    expect(starter.getSnapshot()).toBeNull()
    expect(starter.begin(REQUEST, deps)).toBe(true)
    expect(starter.begin({ ...REQUEST, text: 'another' }, deps)).toBe(false)
    await ended
    expect(sent).toHaveLength(1)
  })
  test('a fast reply belongs only to the request that opened the conversation', async () => {
    const { starter, deps, ended } = run()
    const first = { ...REQUEST, fromHome: true }
    starter.begin(first, deps)
    await ended
    starter.showReply({ ...first, owner: 'someone-else/org' }, 'Other chat')
    expect(starter.getSnapshot()?.reply).toBeUndefined()
    starter.showReply(first, 'Here is the comparison')
    expect(starter.getSnapshot()?.reply).toBe('Here is the comparison')
    starter.forget()
    starter.showReply(first, 'Late reply')
    expect(starter.getSnapshot()).toBeNull()
  })
  test('a failure keeps the words and says at which step; the same request can go again', async () => {
    let refuse = true
    const { starter, deps, ended } = run({
      send: async () => {
        if (refuse) throw new PlatformApiError({ status: 503, code: 'runner_provider_not_configured' as never, message: 'no runner', routeId: 'workspaces.start' })
        return '/there'
      },
    })
    starter.begin(REQUEST, deps)
    const failed = await ended
    expect(failed).toMatchObject({ request: REQUEST, step: 'runner', href: null })
    expect(failed!.problem!.key).toStartWith('cloud.')
    refuse = false
    expect(starter.begin(failed!.request, deps)).toBe(true)
    await new Promise(resolve => setTimeout(resolve))
    expect(starter.getSnapshot()?.href).toBe('/there')
  })
  test('no workspace, one that cannot run, and an error nobody knows each have their words', async () => {
    const problemOf = async (over: Partial<ChatStartDeps>) => {
      const { starter, deps, ended } = run(over)
      starter.begin(REQUEST, deps)
      return (await ended)!.problem!.key
    }
    expect(await problemOf({ workspace: async () => null })).toBe('cloud.start.notAllowed')
    expect(await problemOf({ workspace: async () => workspace() })).toBe('cloud.cowork.noRunnerHere')
    expect(await problemOf({ send: async () => { throw new Error('boom') } })).toBe('cloud.cowork.startFailed')
    expect(await problemOf({ send: async () => { throw new ChatProblem({ key: 'cloud.workspace.repository.error.disk_full' }) } })).toBe('cloud.workspace.repository.error.disk_full')
  })
  test('a workspace with a repository says nothing about a runner beforehand, so its start does', async () => {
    const { starter, sent, deps, ended } = run({ workspace: async () => workspace() })
    starter.begin({ ...REQUEST, repository: { id: 'r1', fullName: 'acme/shop', provider: 'github' } }, deps)
    expect(await ended).toMatchObject({ problem: null, href: '/o/acme/agents/w/1?route=chat' })
    expect(sent).toHaveLength(1)
  })
  test('a start that takes too long ends, and so does one that is forgotten', async () => {
    const never = ({ signal }: { signal: AbortSignal }) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    const late = run({ send: never }, 5)
    late.starter.begin(REQUEST, late.deps)
    expect((await late.ended)!.problem!.key).toBe('cloud.cowork.startFailed')
    let aborted = false
    const left = run({ send: async ({ signal }) => { signal.addEventListener('abort', () => { aborted = true }); return never({ signal }) } })
    left.starter.begin(REQUEST, left.deps)
    await new Promise(resolve => setTimeout(resolve))
    left.starter.forget()
    await new Promise(resolve => setTimeout(resolve))
    expect(aborted).toBe(true)
    expect(left.starter.getSnapshot()).toBeNull()
    expect(left.starter.begin(REQUEST, left.deps)).toBe(true)
  })
})
