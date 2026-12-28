/** Conversations as the chat programs of people need them (CHN-1): `ChannelDesk` brings a message, and asks for its answer until it is there. */
import type { Said, Taken, Talks, Turn } from '../channels/index.ts'
import { problemOfAnswer } from './sentences.ts'
import type { Conversations } from './conversations.ts'
import type { MessagePart } from './types.ts'

export interface TalksOptions {
  conversations: Conversations
  /** Where the person opens a conversation in the Console. */
  linkTo(areaId: string, conversation: string): string
}

export function talksOf({ conversations, linkTo }: TalksOptions): Talks {
  return {
    async agents(areaId, person) {
      return (await conversations.agents(areaId, person)).map(({ package: name, agent, title }) => ({ id: `${name}.${agent}`, title }))
    },
    async say({ areaId, person, agent, conversation, key, text, files, seenBy }: Said): Promise<Taken> {
      if (files.length > 0) return { kind: 'refused', message: 'I cannot read files here yet. Write in words what is in it.' }
      const request = { areaId, person, key, text, seenBy }
      const dot = agent.indexOf('.')
      const taken = conversation === null ? await conversations.begin({ ...request, package: agent.slice(0, dot), agent: agent.slice(dot + 1) }) : await conversations.send({ ...request, conversation })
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
