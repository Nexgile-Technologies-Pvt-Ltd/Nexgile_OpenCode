/**
 * The files of a conversation stand below the message with which each of them came, in every question after it (#2215). A vendor keeps what it has read, and
 * reads it again for a tenth of the price, as long as not one word of it has changed.
 */
import { describe, expect, test } from 'bun:test'
import { withChats, chatWorkflowId } from '@nexgile/agent-spec/chats'
import type { ModelMessage } from '../../contracts/index.ts'
import { figureMap } from '../../testing/figures.ts'
import { MemoryCaseFiles } from '../../testing/memory-files.ts'
import { type AgentStepRequest, agentRequests, type CasePictures, type FileOfCase, runAgentStep } from '../index.ts'
import { PlayedGateway, PlayedModel, says, services } from './support.ts'

const { requestFor } = agentRequests({ dollarsFor: () => '1' })
const pkg = structuredClone(withChats(figureMap()))
const about = requestFor({ pkg, agentId: 'figures', key: 'answer', scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' }, workflowId: chatWorkflowId('figures'), forPerson: 'mia', input: {}, observationIds: [], startedAt: '2027-06-01T09:00:00Z' })

interface Turn { says: string; files?: string[] }
const AT = '2027-06-01T09:00:00Z'
/** What the agent is asked for the last of these messages. `reads`: the files in the order in which a conversation gives them, those of the newest message first. */
function talk(turns: readonly Turn[], reads?: string[]): AgentStepRequest {
  const [now, ...before] = turns.toReversed() as [Turn, ...Turn[]]
  const earlier = before.flatMap(({ files = [] }) => files)
  return {
    ...about,
    chat: {
      history: before.toReversed().flatMap(({ says: words, files }) => [
        { by: 'person' as const, text: files ? `${words}\n\n[With this came: ${files.join(', ')}.]` : words, sentAt: AT, ...(files && { came: { files, words } }) },
        { by: 'agent' as const, text: `About "${words}".` },
      ]),
      sources: [],
      text: now.says,
      sentAt: AT,
    },
    files: (reads ?? [...(now.files ?? []), ...earlier]).map((id) => ({ id, field: { message: now.files?.includes(id) ? 'this' : 'earlier' } })),
  }
}
const textFile = (name: string, text: string, pages: number[] = []): FileOfCase => ({ name, kind: 'text', parts: [{ place: 'Page 1', text }], notes: [], ...(pages.length > 0 && { pictures: { pages, unread: [] } }) })
const FILES = { letter: textFile('letter.pdf', 'The parcel was wet.', [1]), bill: textFile('bill.pdf', 'Invoice INV-7', [1, 2]), note: textFile('note.pdf', 'It came on Monday.', [1]) }

class SeeingModel extends PlayedModel {
  takesPictures = async (): Promise<number> => 1_000
}
const pictures: CasePictures = { forModel: async (_scope, pages) => ({ pictures: pages.map((one) => ({ ...one, jpeg: `picture of ${one.file} ${one.page}` })), shown: [] }) }
async function asked(request: AgentStepRequest): Promise<ModelMessage[]> {
  const model = new SeeingModel([says('So it is.')])
  const result = await runAgentStep(request, services(model, new PlayedGateway({}), { files: new MemoryCaseFiles(FILES), pictures }))
  expect(result.kind).toBe('done')
  return model.requests[0]!.messages
}
const picturesIn = (messages: readonly ModelMessage[]): string[][] => messages.map((one) => (one.role === 'user' ? (one.pictures ?? []).map(({ about: words, file, page }) => `${file}.${page}: ${words.slice(0, words.indexOf('. It'))}`) : []))

describe('the files of a conversation', () => {
  const first: Turn = { says: 'What is this about?', files: ['letter', 'bill'] }
  const second: Turn = { says: 'And when?', files: ['note'] }

  test('stand below their message, with their pictures, so that each question begins word for word as the one before', async () => {
    const [one, two, three] = [await asked(talk([first])), await asked(talk([first, second])), await asked(talk([first, second, { says: 'Thanks' }]))]
    expect(two[0]).toEqual(one[0]!)
    expect(three.slice(0, 3)).toEqual(two)
    expect(one[0]!.text).toStartWith('What is this about?\n\n<data')
    for (const words of ['The parcel was wet.', 'Invoice INV-7']) expect(three.map(({ text }) => text.includes(words))).toEqual([true, false, false, false, false])
    expect(three[2]!.text).toContain('It came on Monday.')
    expect(three.map(({ text }) => text).join()).not.toMatch(/with an earlier message|With this came/)
    expect(picturesIn(three)).toEqual([
      ['letter.1: [The picture of page 1 of file 1, with this message', 'bill.1: [The picture of page 1 of file 2, with this message', 'bill.2: [The picture of page 2 of file 2, with this message'],
      [],
      ['note.1: [The picture of page 1 of file 1, with this message'],
      [],
      [],
    ])
  })

  test('of which one is not read is named as before, and the one that is read stands there too', async () => {
    const [before] = await asked(talk([first, { says: 'So?' }], ['bill']))
    expect(before!.text).toStartWith('What is this about?\n\n[With this came: letter, bill.]\n\n')
    expect(before!.text).toContain('Invoice INV-7')
    expect(before!.text).not.toContain('The parcel was wet.')
  })

  test('whose message the agent does not hear any more stands beside the newest one, and one that came twice stands at each of its messages once', async () => {
    const request = talk([{ says: 'So?' }])
    const [alone] = await asked({ ...request, files: [{ id: 'letter', field: { message: 'earlier' } }] })
    expect(alone!.text).toMatch(/^So\?\n\n[^]*letter\.pdf[^]* with an earlier message[^]*The parcel was wet\./)
    const twice = await asked(talk([{ says: 'One', files: ['letter'] }, { says: 'Two', files: ['letter'] }, { says: 'Three' }], ['letter', 'letter']))
    expect(twice.map(({ text }) => text.split('The parcel was wet.').length - 1)).toEqual([1, 0, 1, 0, 0])
  })
})
