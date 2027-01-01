/** SHW-2: which apps the Share card offers, which address belongs to which app, and its words. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { AUDIENCE_KEYS, audiencesFor, choicesOf, previewOf, sharedAlready, shareProblem, usualAudience } from '../share-model'
import { app, preview } from './fixtures'

const other = '01a2c96f-0000-7000-8000-000000000002'
const said = (choices: ReturnType<typeof choicesOf>) => choices.map((one) => `${one.port} ${one.sessionId ?? '-'} ${one.isRunning ? 'runs' : 'stopped'} ${one.preview?.name ?? 'new'}`)

describe('the apps of the card', () => {
  test('the one on the screen stands first, then those of its chat, then the others; what runs stands before what only has an address', () => {
    const choices = choicesOf({ port: 5173, sessionId: 'chat-a' }, [app(8080), app(3000, 'chat-a'), app(5173, 'chat-a'), app(4000, 'chat-b')], [preview({ id: other, name: 'calm-fox-7', port: 9000, sessionId: 'chat-b' })])
    expect(said(choices)).toEqual(['5173 chat-a runs new', '3000 chat-a runs new', '4000 chat-b runs new', '8080 - runs new', '9000 chat-b stopped calm-fox-7'])
  })
  test('nothing on the screen: an address of this chat stands before another chat that runs', () => {
    expect(said(choicesOf({ port: null, sessionId: 'chat-a' }, [app(4000, 'chat-b')], [preview()]))).toEqual(['5173 chat-a stopped brave-otter-41', '4000 chat-b runs new'])
    expect(choicesOf({ port: null }, [], [])).toEqual([])
  })
  test('an app of another chat on the screen is that chat’s, and two chats with the same port are two apps', () => {
    expect(said(choicesOf({ port: 5173, sessionId: 'chat-b' }, [app(5173, 'chat-a')], [preview()]))).toEqual(['5173 chat-a runs brave-otter-41'])
    expect(said(choicesOf({ port: 5173, sessionId: 'chat-b' }, [app(5173, 'chat-a'), app(5173, 'chat-b')], [preview()]))).toEqual(['5173 chat-b runs new', '5173 chat-a runs brave-otter-41'])
  })
  test('a thread’s app that got another port keeps its address, once', () => {
    expect(said(choicesOf({ port: 5174, sessionId: 'chat-a', isThread: true }, [app(5174, 'chat-a')], [preview()]))).toEqual(['5174 chat-a runs brave-otter-41'])
    // its old port is taken by something of the same chat: two apps
    expect(previewOf([preview()], { port: 5174, sessionId: 'chat-a', isThread: true }, [app(5174, 'chat-a'), app(5173, 'chat-a')])).toBeNull()
    // a chat can have several apps: nobody knows that it is the same one
    expect(said(choicesOf({ port: 5174, sessionId: 'chat-a' }, [app(5174, 'chat-a')], [preview()]))).toEqual(['5174 chat-a runs new', '5173 chat-a stopped brave-otter-41'])
  })
  test('what the closed button says', () => {
    const all = [preview({ id: other, port: 9000, sessionId: 'chat-b', name: 'calm-fox-7' }), preview()]
    expect(sharedAlready(all, { port: 5173, sessionId: 'chat-a' })?.name).toBe('brave-otter-41')
    expect(sharedAlready(all, { port: 3000, sessionId: 'chat-a' })).toBeNull()
    expect(sharedAlready(all, { port: null, sessionId: 'chat-a' })?.name).toBe('brave-otter-41')
    expect(sharedAlready(all, { port: 3000, sessionId: 'chat-a', isThread: true })?.name).toBe('brave-otter-41')
    expect(sharedAlready(all, { port: 9000, sessionId: 'chat-c', isThread: true })).toBeNull()
  })
})

describe('with whom', () => {
  test('a personal space has nobody to name and no organisation', () => {
    expect(audiencesFor({ audiences: ['workspace', 'people', 'org', 'public'], days: 7 }, true)).toEqual(['workspace', 'public'])
    expect(audiencesFor({ audiences: ['workspace', 'people', 'org'], days: 7 }, false)).toEqual(['workspace', 'people', 'org'])
    expect(audiencesFor(undefined, false)).toEqual([])
  })
  test('never the whole internet by itself', () => {
    expect(usualAudience(['workspace', 'people', 'org', 'public'])).toBe('org')
    expect(usualAudience(['workspace', 'people'])).toBe('workspace')
    expect(Object.keys(AUDIENCE_KEYS)).toEqual(['workspace', 'people', 'org', 'public'])
  })
})

test('each refusal has words of its own', () => {
  const problem = (status: number, code: string, reason?: string) => shareProblem(new PlatformApiError({ status, code, message: 'x', ...(reason && { details: { reason } }) } as never)).key
  expect(problem(409, 'conflict', 'workspace_not_running')).toBe('cloud.share.problem.asleep')
  expect(problem(409, 'conflict', 'nothing_listens')).toBe('cloud.share.problem.nothing')
  expect(problem(409, 'conflict', 'already_shared')).toBe('cloud.share.problem.already')
  expect(problem(409, 'conflict', 'changed_meanwhile')).toBe('cloud.share.problem.changed')
  expect(problem(403, 'forbidden', 'preview_rules')).toBe('cloud.share.problem.rules')
  expect(problem(404, 'not_found')).toBe('cloud.share.problem.ended')
  expect(problem(409, 'conflict', 'toString')).not.toStartWith('cloud.share.problem')
})
