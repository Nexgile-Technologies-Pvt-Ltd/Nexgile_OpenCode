/**
 * A talk with the agent in the browser (EVR-4): the microphone and the words are made up (`microphone.ts`, `infra/dev/made-up-speech.ts`), the speech service and the
 * voice are the stack's (`infra/dev/made-up-voices.ts`), and the model is the test's.
 */
import type { Page } from '@playwright/test'
import { type FakeResponder, type FakeTurn, lastMessageRole, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { sayWords } from '../../../../infra/dev/made-up-speech.ts'
import { setFlag } from './admin.ts'
import type { ScriptedModel, TestOrg } from './fixtures.ts'
import { say } from './microphone.ts'
import { asOwner } from './workspace.ts'

const FLAGS = ['cloud.handoff', 'cloud.dictation_languages', 'cloud.voice_talk', 'cloud.start_outside'] as const
export async function talkIs(isOn: boolean, org: { slug: string }, flags: readonly string[] = FLAGS): Promise<void> {
  for (const flag of flags) await setFlag(flag, isOn ? '--allow-org' : '--remove-allow-org', org.slug)
}

/** One connection that hears and speaks, beside that of the model. */
export const VOICE = { slug: 'voice', name: 'Our voice service', presetId: 'mistral', providerType: 'pi', workspaceScope: 'all' } as const
export async function shareTalk(org: TestOrg, { model }: ScriptedModel, hasVoice = true): Promise<void> {
  // The platform asks a provider at its own address; the stack's model stands there
  const name = `direct/${model}`
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    await client.call('ai.connections.create', { params, body: { slug: 'quick', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [name], defaultModel: name, apiKey: `made-up-key-${org.slug}`, workspaceScope: 'all' } })
    const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
    await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'quick' } })
    if (hasVoice) await client.call('ai.connections.create', { params, body: { ...VOICE, apiKey: `made-up-${org.slug}` } })
  })
}

type Message = { role?: string; content?: unknown }
const textOf = ({ content }: Message): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? '').join('\n') : '')
const messagesIn = (body: unknown): Message[] => (body as { messages?: Message[] }).messages ?? []
/** What the person said last, in a request to the model of a talk. */
export const saidIn = (body: unknown): string => textOf(messagesIn(body).findLast(({ role }) => role === 'user') ?? {}).split('\n').at(-1)!.trim()
/** Everything that the person said, as the model hears it. */
export const allSaidIn = (body: unknown): string[] => messagesIn(body).filter(({ role }) => role === 'user').map(textOf)
/** The word that the desk of the talk has for a chat or thread. */
export const refIn = (body: unknown, title: string): string => {
  const text = toolResultTexts(body).join('\n')
  const line = text.split('\n').find((one) => one.includes(title) && /\((w[0-9a-z]+)\)/.test(one))
  if (!line) throw new Error(`nothing named ${title} in what the desk said: ${text.slice(0, 500)}`)
  return /\((w[0-9a-z]+)\)/.exec(line)![1]!
}

export interface TalkWay {
  /** What the model looks at before it answers. */
  looks?: Array<{ name: string; arguments: Record<string, unknown> }>
  says: FakeTurn | ((body: unknown) => FakeTurn)
}
/** The model of a talk: for each thing that is said what it looks at, and then what it answers. */
export const answersBy = (ways: Readonly<Record<string, TalkWay>>): FakeResponder => (body) => {
  const way = Object.entries(ways).find(([words]) => saidIn(body).includes(words))?.[1]
  if (!way) return { content: `I heard: ${saidIn(body)}` }
  if (way.looks && lastMessageRole(body) === 'user') return { toolCalls: way.looks as never }
  return typeof way.says === 'function' ? way.says(body) : way.says
}

/** The person says these words of `TALK_WORDS`. */
export const speaks = (page: Page, ...words: string[]): Promise<void> => say(page, sayWords(words, { sampleRate: 48_000, pauseSeconds: 0 }), 48_000)

/** The sentences that the page had read aloud by the service, in their order. */
export function sentencesRead(page: Page): string[] {
  const read: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/talk\/calls\/[^/]+\/speech$/.test(new URL(request.url()).pathname)) read.push((request.postDataJSON() as { text: string }).text)
  })
  return read
}

/** A phone without a voice of its own: what nobody reads aloud is seen as such. */
export async function withoutBrowserVoice(page: Page): Promise<void> {
  await page.addInitScript(() => { Object.defineProperty(window, 'speechSynthesis', { value: undefined }) })
}

/** Stands where the platform carries out what was agreed on, and keeps what came. */
export async function takesDeeds(page: Page, says: Array<'taken' | 'over' | 'gone' | 'cut' | { status: number; code: string; reason?: string }> = ['taken'], onTaken?: () => Promise<void>): Promise<Array<{ id: string; yes: string; deed: Record<string, unknown> }>> {
  const came: Array<{ id: string; yes: string; deed: Record<string, unknown> }> = []
  let n = 0
  await page.route(/\/talk\/calls\/[^/]+\/deeds$/, async (route) => {
    const said = says[Math.min(n++, says.length - 1)]!
    came.push(route.request().postDataJSON())
    if (said === 'cut') return route.abort('connectionreset')
    if (typeof said === 'object') return route.fulfill({ status: said.status, json: { error: { code: said.code, message: said.code, requestId: 'e2e', ...(said.reason && { details: { reason: said.reason } }) } } })
    if (said === 'taken') await onTaken?.()
    return route.fulfill({ json: { result: said, thread: null } })
  })
  return came
}
