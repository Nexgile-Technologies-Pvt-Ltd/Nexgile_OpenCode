/**
 * Studio's assistant with a real model. The prompt, the tools over `/mcp`, the check and the draft are those that people get, in a service of
 * its own with a throwaway database of this machine. Only the program around the model is not the runner of a workspace
 * (apps/platform-api/bench/studio-assistant).
 */
import type { StudioChatMessage, StudioDraft } from '@nexgile/platform-client'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
import { createModelClient, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { assistantWorld, type AssistantWorld } from '../../apps/platform-api/src/studio/assistant/__tests__/assistant-world.ts'
import { realModel, type Proposal, type RealModel } from '../../apps/platform-api/bench/studio-assistant/real-model.ts'
import { must } from './scenario.ts'
import { atTheEnd, type TextFile } from './studio.ts'
import { needsModel } from './tries.ts'

export const needsAssistant = () => needsModel() ?? (process.env.TEST_DATABASE_URL ? null : 'it needs a PostgreSQL of this machine: TEST_DATABASE_URL')

async function begin(): Promise<{ world: AssistantWorld; player: RealModel }> {
  const reading = readModelSettings({
    connections: { vendor: { kind: 'openai-compatible', key: { env: 'DEEPSEEK_API_KEY' }, address: 'https://api.deepseek.com/v1' } },
    areas: { studio: { main: { connection: 'vendor', model: 'deepseek-v4-pro', thinking: 'low' } } },
  })
  if (!reading.ok) throw new Error(reading.problems.map(({ message }) => message).join(' '))
  const secrets = localSecrets(process.env, process.cwd())
  const world = await assistantWorld('scenarios-assistant', { withoutLimits: true })
  atTheEnd(() => world.close())
  const model = createModelClient({
    settings: () => reading.settings,
    secrets,
    network: await openNetwork({ settings: networkSettings.parse({}), secret: (place) => secrets.read(place), readFile: (path) => Bun.file(path).text() }),
    reserveTested: () => Promise.resolve(false),
    stops: { covering: () => Promise.resolve(null) },
    tell: () => Promise.resolve(),
    clock: systemClock,
  })
  // the runner of a workspace asks again when the line to the vendor breaks in the middle of an answer, and so do the agents of the Runtime
  const patient: typeof model = {
    ...model,
    async call(...request) {
      for (let count = 1; ; count++) {
        const said = await model.call(...request)
        if (said.kind !== 'failed' || said.code !== 'broken_answer' || count === 3) return said
        await Bun.sleep(1_000 * count)
      }
    },
  }
  const player = realModel({ world, model: patient, areaId: 'studio', role: 'main' })
  world.model = player.play
  return { world, player }
}
let running: ReturnType<typeof begin> | undefined

export interface Conversation {
  answers: StudioChatMessage[]
  /** What the person would take over, or null when nothing was proposed. */
  draft: StudioDraft | null
  proposals: Proposal[]
  /** The files of the project itself, which only a person changes. */
  files: Map<string, string>
}

/** What happened in the project before the person writes. */
export type Before = (world: AssistantWorld, project: string) => Promise<unknown>

/** What a person writes next, which can depend on whether something is proposed by then. Null: they write nothing. */
export type Message = string | ((hasDraft: boolean) => string | null)
/** A person writes these messages, one after the other, in a project with these files. */
export const talk = (files: readonly TextFile[], ...messages: Message[]): Promise<Conversation> => talkAfter(files, () => Promise.resolve(), ...messages)

export async function talkAfter(files: readonly TextFile[], before: Before, ...messages: Message[]): Promise<Conversation> {
  const { world, player } = await (running ??= begin())
  const person = world.c.members.A.owner
  const project = await world.project([...files])
  await before(world, project)
  const answers: StudioChatMessage[] = [], proposals: Proposal[] = []
  let chatId: string | undefined
  for (const message of messages) {
    const text = typeof message === 'string' ? message : message(chatId !== undefined && (await world.draft(person, project, chatId)) !== null)
    if (text === null) continue
    const sent = await world.send(person, project, text, chatId)
    chatId = sent.chatId
    await player.finished(sent.answerId)
    const answer = await world.ended(person, project, chatId, sent.answerId)
    must(answer.status === 'done', `the answer ended with ${player.problems.get(answer.id) ?? answer.error ?? answer.status}`)
    answers.push(answer)
    proposals.push(...(player.proposals.get(answer.id) ?? []))
  }
  return { answers, proposals, draft: await world.draft(person, project, chatId!), files: await world.files(project) }
}
