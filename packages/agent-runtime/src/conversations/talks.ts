/** Conversations as the chat programs of people need them (CHN-1): `ChannelDesk` brings a message, and asks for its answer until it is there. */
import { MOST_FILES, SHOW_SHEET } from '../agent-step/index.ts'
import { leftOutIn, unsourcedIn } from '../claims/index.ts'
import type { AnswerFile, Said, Taken, TalkAnswer, Talks, Turn } from '../channels/index.ts'
import { type Files, USUAL_MOST_OF_A_FILE } from '../files/index.ts'
import type { FileGiver } from '../store/index.ts'
import { problemOfAnswer } from './sentences.ts'
import type { Conversations } from './conversations.ts'
import type { MessagePart } from './types.ts'

/** Takes in what somebody has sent in a chat program, as if they had handed it in themselves, and gives what an answer has beside its words. */
export type TakesFiles = Pick<Files, 'begin' | 'receive' | 'drop' | 'named' | 'whole'> & { isOn(areaId: string): boolean }

type Of<Kind extends MessagePart['kind']> = Extract<MessagePart, { kind: Kind }>
const partsOf = <Kind extends MessagePart['kind']>(parts: readonly MessagePart[], kind: Kind): Array<Of<Kind>> => parts.filter((part): part is Of<Kind> => part.kind === kind)
/** `[source 2]`, as a chat program shows it beside a list with the number 2. */
const shortSigns = (text: string): string => text.replace(/\[source (\d+)\]/g, '[$1]')

export interface TalksOptions {
  conversations: Conversations
  /** Without it, or in an area that takes none, a person reads that no file comes with a message here. */
  files?: TakesFiles
  /** Where the person opens a conversation in the Console. */
  linkTo(areaId: string, conversation: string, sheet?: { sheet: number; version: number }): string
}

export function talksOf({ conversations, files: desk, linkTo }: TalksOptions): Talks {
  return {
    async agents(areaId, person) {
      return (await conversations.agents(areaId, person)).map(({ package: name, agent, title, description }) => ({ id: `${name}.${agent}`, title, description }))
    },
    async say({ areaId, person, agent, conversation, key, text, files, before, seenBy, channel }: Said): Promise<Taken> {
      const given = await takeIn(desk, areaId, person.id, files)
      if ('refused' in given) return { kind: 'refused', message: given.refused }
      const request = { areaId, person, key, text, seenBy, files: given.ids, before, channel }
      const dot = agent.indexOf('.')
      const taken = conversation === null ? await conversations.begin({ ...request, package: agent.slice(0, dot), agent: agent.slice(dot + 1) }) : await conversations.send({ ...request, conversation })
      // the same message came before, with these files
      if (taken.kind === 'refused' || !taken.isNew) for (const id of given.ids) await desk!.drop(areaId, id, { kind: 'person', id: person.id })
      return taken.kind === 'taken' ? { kind: 'taken', conversation: taken.conversation, turn: String(taken.turn) } : { kind: 'refused', message: taken.message }
    },
    async turn(areaId, { conversation, turn }): Promise<Turn> {
      const found = await conversations.answerTo(areaId, conversation, Number(turn))
      if (!found) return { kind: 'gone' }
      const { message, agent, caseId, isForAll, lacksPerson } = found
      const needsThem = lacksPerson && { needsThem: true as const }
      const link = linkTo(areaId, conversation)
      const file = ({ id, name, type, size }: Of<'file'>): AnswerFile => ({ ref: `${conversation}/${turn}/${id}`, name, type, size, link })
      const text = partsOf(message.parts, 'text')[0]?.text ?? ''
      const [held] = partsOf(message.parts, 'held')
      const [unsourced, leftOut] = [unsourcedIn(text, held), leftOutIn(held)]
      // an answer that has changed one of them twice means the last one
      const made = new Map(partsOf(message.parts, 'tool').flatMap(({ tool, state, sheet, title }) => (tool.id === SHOW_SHEET && state === 'read' && sheet ? [[sheet.sheet, { title: title === tool.id ? null : title, link: linkTo(areaId, conversation, sheet) }]] : [])))
      const answer: TalkAnswer = {
        text: shortSigns(text), ...(unsourced.length > 0 && { unsourced: unsourced.map(({ at, kind }) => ({ at: shortSigns(text.slice(0, at)).length, kind })) }), ...(leftOut.length > 0 && { leftOut }), agent, link, caseId, seenBy: isForAll ? 'everyone' : 'asker', files: partsOf(message.parts, 'file').map(file), ...(made.size > 0 && { beside: [...made.values()] }),
        sources: partsOf(message.parts, 'source').map(({ title, document }) => ({ title, link: document?.address ?? null })),
      }
      if (message.state === 'answered') return { kind: 'done', answer, ...needsThem }
      if (message.state === 'stopped') return { kind: 'stopped', answer }
      if (message.state === 'failed') {
        const { code, message: text } = message.problem ?? problemOfAnswer(null)
        return { kind: 'done', answer: { ...answer, text, failed: { code, run: message.runId }, unsourced: [], leftOut: [], sources: [], files: [], beside: [] }, ...needsThem }
      }
      return { kind: 'works', answer, ...needsThem, ...(message.state === 'waits' && { waits: 'for_person' }), ...(message.state === 'held' && { waits: 'held' }) }
    },
    async stop(areaId, { personId, conversation, turn }) {
      return ((await conversations.stop(areaId, personId, conversation, Number(turn))) ?? []).length > 0
    },
    async file(areaId, personId, ref) {
      const [conversation = '', turn = '', id = ''] = ref.split('/')
      const found = (await conversations.get(areaId, personId, conversation)) && (await conversations.answerTo(areaId, conversation, Number(turn)))
      const part = found && partsOf(found.message.parts, 'file').find((one) => one.id === id)
      // it stands in an answer to this person, so they may have it, and an agent has made it
      const row = part && desk ? await desk.named(areaId, id) : null
      const bytes = row && (await desk!.whole(areaId, row))
      return part && bytes ? { file: { ref, name: part.name, type: part.type, size: part.size, link: linkTo(areaId, conversation) }, bytes } : null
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
