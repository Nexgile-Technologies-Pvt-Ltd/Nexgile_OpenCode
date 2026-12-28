/** Conversations as the chat programs of people need them (CHN-1): `ChannelDesk` brings a message, and asks for its answer until it is there. */
import { MOST_FILES } from '../agent-step/index.ts'
import type { Said, Taken, Talks, Turn } from '../channels/index.ts'
import { type Files, USUAL_MOST_OF_A_FILE } from '../files/index.ts'
import type { FileGiver } from '../store/index.ts'
import { problemOfAnswer } from './sentences.ts'
import type { Conversations } from './conversations.ts'
import type { MessagePart } from './types.ts'

/** Takes in what somebody has sent in a chat program, as if they had handed it in themselves. */
export type TakesFiles = Pick<Files, 'begin' | 'receive' | 'drop'> & { isOn(areaId: string): boolean }

export interface TalksOptions {
  conversations: Conversations
  /** Without it, or in an area that takes none, a person reads that no file comes with a message here. */
  files?: TakesFiles
  /** Where the person opens a conversation in the Console. */
  linkTo(areaId: string, conversation: string): string
}

export function talksOf({ conversations, files: desk, linkTo }: TalksOptions): Talks {
  return {
    async agents(areaId, person) {
      return (await conversations.agents(areaId, person)).map(({ package: name, agent, title }) => ({ id: `${name}.${agent}`, title }))
    },
    async say({ areaId, person, agent, conversation, key, text, files, seenBy }: Said): Promise<Taken> {
      const given = await takeIn(desk, areaId, person.id, files)
      if ('refused' in given) return { kind: 'refused', message: given.refused }
      const request = { areaId, person, key, text, seenBy, files: given.ids }
      const dot = agent.indexOf('.')
      const taken = conversation === null ? await conversations.begin({ ...request, package: agent.slice(0, dot), agent: agent.slice(dot + 1) }) : await conversations.send({ ...request, conversation })
      // the same message came before, with these files
      if (taken.kind === 'refused' || !taken.isNew) for (const id of given.ids) await desk!.drop(areaId, id, { kind: 'person', id: person.id })
      return taken.kind === 'taken' ? { kind: 'taken', conversation: taken.conversation, turn: String(taken.turn) } : { kind: 'refused', message: taken.message }
    },
    async turn(areaId, { conversation, turn }): Promise<Turn> {
      const found = await conversations.answerTo(areaId, conversation, Number(turn))
      if (!found) return { kind: 'gone' }
      const { message, isForAll } = found
      const seenBy = isForAll ? 'everyone' : 'asker'
      const link = linkTo(areaId, conversation)
      if (message.state === 'answered') {
        const text = message.parts.find((part) => part.kind === 'text')?.text ?? ''
        const sources = message.parts.filter((part): part is Extract<MessagePart, { kind: 'source' }> => part.kind === 'source')
        return { kind: 'done', answer: { text, sources: sources.map(({ title, document }) => ({ title, link: document?.address ?? null })), link, seenBy } }
      }
      if (message.state === 'failed') return { kind: 'done', answer: { text: (message.problem ?? problemOfAnswer(null)).message, sources: [], link, seenBy } }
      if (message.state === 'stopped') return { kind: 'done', answer: { text: 'This answer was stopped.', sources: [], link, seenBy } }
      return { kind: 'works' }
    },
  }
}

const TOO_LARGE = `A file for this conversation has at most ${USUAL_MOST_OF_A_FILE / 1024 / 1024} MB.`

/** What came is deleted again when one of them cannot come in. */
async function takeIn(desk: TakesFiles | undefined, areaId: string, person: string, files: Said['files']): Promise<{ ids: string[] } | { refused: string }> {
  if (files.length === 0) return { ids: [] }
  if (!desk?.isOn(areaId)) return { refused: 'I cannot read files here. Write in words what is in it.' }
  if (files.length > MOST_FILES) return { refused: `At most ${MOST_FILES} files come with one message.` }
  if (files.some(({ size }) => size !== null && size > USUAL_MOST_OF_A_FILE)) return { refused: TOO_LARGE }
  const by: FileGiver = { kind: 'person', id: person }
  const ids: string[] = []
  for (const { name, type, bytes: load } of files) {
    const bytes = await load()
    const begun = bytes.length > USUAL_MOST_OF_A_FILE ? { kind: 'refused' as const, message: TOO_LARGE } : await desk.begin({ areaId, by, name, type, size: bytes.length })
    if (begun.kind === 'begun') ids.push(begun.file.id)
    const received = begun.kind === 'refused' ? begun : await desk.receive({ areaId, id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
    if (received.kind === 'refused') {
      for (const id of ids) await desk.drop(areaId, id, by)
      return { refused: `"${name}" cannot come in here. ${received.message}` }
    }
  }
  return { ids }
}
