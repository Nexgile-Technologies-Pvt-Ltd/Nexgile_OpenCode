/** DPH-8: what the agent took from pictures and notes, as the chat shows it, and what a person makes of it. */
import { describe, expect, test } from 'bun:test'
import { TAKEN_LIMITS, type AgentChatModelChoice, AgentModels, type TakenLine, type TakenList } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { en, render, textOf } from '../../__tests__/fixtures'
import { QuestionsCard } from '../../agent/chat/QuestionsCard'
import type { CardStanding } from '../../agent/chat/questions'
import { BlindModel, blindModel } from '../BlindModel'
import { addFault, foldedLines, holdsTooLong, linesLeft, listTitle, newTakenDraft, partName, pictureOfList, pictureOfSource, picturesToKeep, takenAnswer, toggled, whereWords, withAdded } from '../model'
import { fitted, SHOWN_MAX_BYTES, SHOWN_MAX_PIXELS, shrunkPicture, type Shrinker } from '../shrink'

const t = en
const html = render
const words = (markup: string) => textOf(markup).replace(/\s+/g, ' ')

let n = 0
const line = (kind: TakenLine['kind'], name: string, over: Partial<TakenLine> = {}): TakenLine => ({ id: `L${++n}`, kind, name, says: '', box: { x: 10, y: 10, width: 20, height: 5 }, quote: null, unclear: false, differs: [], at: null, ...over })
const list = (id: string, lines: TakenLine[], over: Partial<TakenList> = {}): TakenList => ({ id, from: 'attachment', refId: `ref-${id}`, version: null, page: null, picture: null, name: `${id}.png`, isPicture: true, width: 1200, height: 800, leftOut: 0, lines, ...over })
const invoice = () => {
  n = 0
  return list('S1', [
    ...['Supplier', 'Amount', 'Due day', 'Cost centre'].map((name) => line('field', name)),
    ...['Approve', 'Reject', 'Ask'].map((name) => line('button', name, name === 'Approve' ? { says: 'grey' } : {})),
    line('message', 'The amount is missing'), line('message', 'Sent to the ledger'),
    line('number', '3', { says: 'red, at the top', unclear: true }),
  ])
}
const notes = (over: Partial<TakenLine> = {}) => list('S2', ['Above 5,000 euros two people approve', 'The list is sorted by the due day', 'Nobody approves twice', 'A deputy approves in the holidays', 'The limit is 10,000'].map((says, i) => line('fact', '', { says, box: null, quote: says, ...(i === 4 ? over : {}) })), { name: 'Meeting.vtt', isPicture: false, width: null, height: null })

describe('the lists', () => {
  test('are named by what they are of, count what a picture has and show the first lines of notes; what is asked stands out', () => {
    const [picture, meeting] = [invoice(), notes({ differs: ['L1'] })]
    expect(listTitle(picture, true, t)).toBe('What I took from the picture, 10')
    expect(listTitle(picture, false, t)).toBe('What I took from S1.png, 10')
    expect(listTitle({ ...picture, page: 3, name: 'Offer.pdf' }, true, t)).toBe('What I took from page 3 of Offer.pdf, 10')
    expect(listTitle({ ...picture, picture: 2, name: 'Slides.pptx' }, true, t)).toBe('What I took from picture 2 in Slides.pptx, 10')
    expect(listTitle(meeting, true, t)).toBe('What I took from Meeting.vtt, 5')
    expect(listTitle({ ...meeting, from: 'message', name: '' }, true, t)).toBe('What I took from your question, 5')
    expect(foldedLines(picture)).toMatchObject({ shown: [{ name: '3' }], hidden: 9 })
    expect(foldedLines(meeting).shown.map((l) => l.says.slice(0, 5))).toEqual(['Above', 'The l', 'Nobod', 'A dep', 'The l'])
    expect(foldedLines({ ...meeting, lines: [...meeting.lines, line('fact', '', { says: 'x' })] })).toMatchObject({ hidden: 2 })
    expect(foldedLines({ ...picture, lines: picture.lines.slice(0, 1) }).hidden).toBe(0)
  })

  test('a part is named by its kind and name, by what it shows without a name, and where it is in words', () => {
    expect(partName({ kind: 'button', name: 'Approve', says: 'grey' }, t)).toBe('button Approve')
    expect(partName({ kind: 'state', name: '', says: 'x'.repeat(200) }, t)).toBe(`state ${'x'.repeat(59)}…`)
    // what somebody wrote is no markup and no key of a word
    expect(partName({ kind: 'field', name: '<b>{{name}}</b> $t(common.close)', says: '' }, t)).toContain('<b>')
    expect([[0, 0], [45, 45], [90, 0], [0, 90], [90, 90], [45, 0]].map(([x, y]) => whereWords({ x: x!, y: y!, width: 10, height: 10 }, t))).toEqual(['At the top left', 'In the middle', 'At the top right', 'At the bottom left', 'At the bottom right', 'At the top, in the middle'])
  })

  test('the picture opens where it is: attached, a page of it, a file of Knowledge and its pictures, a frame that is kept', () => {
    const base = { from: 'attachment' as const, refId: 'a1', version: null, page: null, picture: null, isPicture: true }
    expect(pictureOfList('o', 'c', base)).toBe('/api/v1/orgs/o/agent-chats/c/attachments/a1/file')
    expect(pictureOfList('o', 'c', { ...base, page: 3 })).toBe('/api/v1/orgs/o/agent-chats/c/attachments/a1/pages/3')
    expect(pictureOfList('o', 'c', { ...base, from: 'knowledge', version: 2 })).toBe('/api/v1/orgs/o/knowledge/a1/versions/2/download')
    expect(pictureOfList('o', 'c', { ...base, from: 'knowledge', version: 2, page: 4 })).toBe('/api/v1/orgs/o/knowledge/a1/pictures/page-4')
    expect(pictureOfList('o', 'c', { ...base, from: 'knowledge', version: 2, picture: 7 })).toBe('/api/v1/orgs/o/knowledge/a1/pictures/number-7')
    expect([pictureOfList('o', 'c', { ...base, isPicture: false }), pictureOfList('o', 'c', { ...base, from: 'frame' })]).toEqual([null, null])
    const part = { kind: 'button' as const, name: 'Approve', says: '', box: null, page: null, picture: null, width: null, height: null }
    const source = { kind: 'attachment' as const, fileId: null, fileVersion: null, refId: 'a1', sourceRef: { agentChatId: 'c9' }, frame: null, part } as unknown as Parameters<typeof pictureOfSource>[2]
    expect(pictureOfSource('o', 'p', source)).toBe('/api/v1/orgs/o/agent-chats/c9/attachments/a1/file')
    expect(pictureOfSource('o', 'p', { ...source, sourceRef: null })).toBeNull()
    expect(pictureOfSource('o', 'p', { ...source, kind: 'frame', frame: { frameId: 'f', seen: { version: 2, picture: 'here' } } as never })).toBe('/api/v1/orgs/o/spec-projects/p/figma/frames/f/versions/2/picture')
    expect(pictureOfSource('o', null, { ...source, kind: 'frame', frame: { frameId: 'f', seen: { version: 2, picture: 'here' } } as never })).toBeNull()
  })
})

describe('what a person makes of them', () => {
  test('a line is left out and taken back, others are added; what was typed and not added yet goes too', () => {
    const lists = [invoice(), notes()]
    let draft = toggled(toggled(toggled(newTakenDraft(), 'L2'), 'L3'), 'L3')
    draft = withAdded({ ...draft, typing: { S1: '  A button   Print ', S2: 'And a limit of 50,000' } }, 'S1')
    expect(draft).toMatchObject({ added: [{ list: 'S1', text: 'A button Print' }], typing: { S1: '' } })
    expect(linesLeft(lists, draft)).toBe(15)
    expect(takenAnswer(lists, draft, true)).toEqual({ struck: ['L2'], added: [{ list: 'S1', text: 'A button Print' }, { list: 'S2', text: 'And a limit of 50,000' }], keepPictures: true })
    expect(takenAnswer(lists, { ...draft, keep: false }, true).keepPictures).toBe(false)
    expect(takenAnswer(lists, draft, false)).not.toHaveProperty('keepPictures')
    // nothing is kept of a picture that is left out whole, nor of one that Knowledge has
    const none = { ...newTakenDraft(), struck: new Set(lists[0]!.lines.map((l) => l.id)) }
    expect([picturesToKeep(lists, none), picturesToKeep([{ ...lists[0]!, from: 'knowledge' }], newTakenDraft())]).toEqual([0, 0])
    expect(takenAnswer(lists, none, true)).not.toHaveProperty('keepPictures')
  })

  test('nothing, too much and too many are no lines', () => {
    const at = (text: string, added = 0) => addFault({ ...newTakenDraft(), typing: { S1: text }, added: Array.from({ length: added }, () => ({ list: 'S1', text: 'x' })) }, 'S1')
    expect([at('  '), at('ü'.repeat(TAKEN_LIMITS.addedChars)), at('ü'.repeat(TAKEN_LIMITS.addedChars + 1)), at('x', TAKEN_LIMITS.added)]).toEqual(['empty', null, 'tooLong', 'tooMany'])
    expect(holdsTooLong([{ id: 'S1' }], { ...newTakenDraft(), typing: { S1: 'x'.repeat(301) } })).toBe(true)
    expect(holdsTooLong([{ id: 'S1' }], newTakenDraft())).toBe(false)
  })
})

describe('the card', () => {
  const question = { id: 'q1', kind: 'choice' as const, text: 'What does the red 3 mean?', options: [{ id: 'a', label: 'Overdue invoices' }, { id: 'b', label: 'Filters' }], recommended: 'a', other: true }
  const card = (standing: CardStanding, over: { mayKeep?: boolean; lists?: TakenList[]; questions?: boolean } = {}) =>
    html(<QuestionsCard message={{ id: 'm1' }} questions={over.questions === false ? [] : [question as never]} standing={standing} busy={false} locale="en" onAnswer={() => {}} taken={{ lists: over.lists ?? [invoice(), notes()], orgId: 'o', chatId: 'c', mayKeep: over.mayKeep ?? true }} />)

  test('open: the lists with their counts, what is asked, the questions, the picture to keep and what may be pressed', () => {
    const markup = card({ kind: 'open' })
    const said = words(markup)
    for (const part of ['Is this what you mean?', 'What I took from the picture, 10', '4 fields, 3 buttons, 2 messages', 'each one a criterion', 'number 3 has no explanation', 'the agent asks', 'What I took from Meeting.vtt, 5', '2 more', 'What does the red 3 mean?', 'Keep the picture in Knowledge', 'Write the criteria', 'Write nothing']) expect(said).toContain(part)
    // the order of the drawing: what was taken, then what is asked
    expect(said.indexOf('Meeting.vtt')).toBeLessThan(said.indexOf('What does the red 3 mean?'))
    expect(markup).toMatch(/<button[^>]*data-questions-submit[^>]*>/)
    expect(markup).not.toMatch(/<button[^>]*disabled=""[^>]*data-questions-submit/)
    expect(markup).toContain('aria-expanded="false"')
    expect(words(card({ kind: 'open' }, { mayKeep: false }))).not.toContain('Keep the picture')
    // without a question the lists alone can be answered
    expect(words(card({ kind: 'open' }, { questions: false }))).toContain('Write the criteria')
    expect(words(card({ kind: 'open' }, { lists: [{ ...invoice(), leftOut: 2 }] }))).toContain('2 lines that you left out before are not listed again.')
  })

  test('answered, skipped and passed over: nothing can be pressed, and what was left out and added is there', () => {
    const answers = { messageId: 'm1', skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }], taken: { struck: ['L10'], added: [{ list: 'S1', text: 'A button Print' }] } }
    const markup = card({ kind: 'answered', answers: answers as never })
    const said = words(markup)
    for (const part of ['What the agent took', 'left out', 'A button Print', 'added by you', 'Overdue invoices']) expect(said).toContain(part)
    for (const gone of ['data-taken-strike', 'data-taken-add=', 'data-questions-submit', 'type="checkbox"']) expect(markup).not.toContain(gone)
    expect(words(card({ kind: 'answered', answers: { messageId: 'm1', skipped: true, answers: [] } as never }))).toContain('You said to write nothing from it.')
    expect(words(card({ kind: 'closed' }))).toContain('The chat went on without an answer to this.')
  })
})

describe('a model that cannot look at pictures', () => {
  const list: AgentModels = { default: { connection: 'main', connectionName: 'Main', model: 'reader', seesPictures: false }, models: [{ connection: 'main', connectionName: 'Main', model: 'reader', seesPictures: false }, { connection: 'main', connectionName: 'Main', model: 'looker', seesPictures: true }, { connection: 'own', connectionName: 'Own', model: 'unknown' }] }
  const by = (value: AgentChatModelChoice | null = null, more: object = {}): Parameters<typeof blindModel>[0] => ({ state: { status: 'ready', list } as never, value, word: null, words: null, ...more })
  test('is named with those that can; nothing is said of one that can, or that nobody knows', () => {
    expect(blindModel(by(), 'other')).toEqual({ model: 'reader', others: [{ connection: 'main', model: 'looker' }] })
    expect(blindModel(by({ connection: 'main', model: 'looker' }), 'other')).toBeNull()
    expect(blindModel(by({ connection: 'own', model: 'unknown' }), 'other')).toBeNull()
    expect(blindModel(null, 'other')).toBeNull()
    expect(words(html(<BlindModel blind={blindModel(by(), 'other')!} disabled={false} onChoose={() => {}} />))).toContain('reader cannot look at pictures. It would use only what is written. Choose a model that can: Use looker')
    expect(words(html(<BlindModel blind={{ model: 'reader', others: [] }} disabled={false} onChoose={() => {}} />))).toContain('no other model of this project can')
    // the first three, and one press for the others
    const many = { model: 'reader', others: Array.from({ length: 8 }, (_, n) => ({ connection: 'main', model: `looker-${n + 1}` })) }
    expect(words(html(<BlindModel blind={many} disabled={false} onChoose={() => {}} />))).toContain('Use looker-1 Use looker-2 Use looker-3 5 more')
    expect(words(html(<BlindModel blind={{ ...many, others: many.others.slice(0, 3) }} disabled={false} onChoose={() => {}} />))).not.toContain('more')
  })
})

describe('the model behind a word (TIM-2) that cannot look at pictures', () => {
  const list: AgentModels = { default: { connection: 'main', connectionName: 'Main', model: 'middle', seesPictures: true }, models: ['middle', 'strong', 'small'].map((model) => ({ connection: 'main', connectionName: 'Main', model, seesPictures: model !== 'strong' })) }
  const now = (model: string) => ({ model, insteadOf: null })
  const by = (word: 'recommended' | 'strong' | 'quick' | null, isSet = true, value: AgentChatModelChoice | null = null): Parameters<typeof blindModel>[0] => ({ state: { status: 'ready', list } as never, value, word, words: { words: { canChoose: true, isSet, words: { recommended: now('middle'), strong: now('strong'), quick: now('small') } } } })
  test('the word, and for Recommended what is asked for, say which model would answer', () => {
    expect(blindModel(by('strong'), 'read')?.model).toBe('strong')
    expect(blindModel(by('quick'), 'build')).toBeNull()
    expect(blindModel(by('recommended'), 'build')?.model).toBe('strong')
    expect(blindModel(by(null), 'build')?.model).toBe('strong')
    expect(blindModel(by('recommended'), 'other')).toBeNull()
    // nothing stands behind the words yet: the default answers
    expect(blindModel(by(null, false), 'build')).toBeNull()
    // a model named under Details counts more than a word
    expect(blindModel(by(null, true, { connection: 'main', model: 'strong' }), 'other')?.model).toBe('strong')
  })
})

describe('a picture that is too large for a model', () => {
  const by = (width: number, height: number, sizeOf: (w: number, type: string) => number): Shrinker & { asked: string[] } => {
    const asked: string[] = []
    return { asked, size: async () => ({ width, height, close: () => asked.push('closed') }), write: async (_, to, type) => (asked.push(`${to.width}x${to.height} ${type}`), new Blob([new Uint8Array(sizeOf(to.width, type))], { type })) }
  }
  const file = (name: string, bytes: number, type: string) => new File([new Uint8Array(bytes)], name, { type })

  test('is made smaller, a photo as a photo and a drawing as a drawing where that is small enough', async () => {
    expect([SHOWN_MAX_BYTES, SHOWN_MAX_PIXELS]).toEqual([SPECS_MCP_LIMITS.imageModelBytes, SPECS_MCP_LIMITS.imageModelPixels])
    expect(fitted(6000, 4000, 3500)).toEqual({ width: 3500, height: 2333 })
    const photo = by(6000, 4000, (w) => w * 1000)
    const made = await shrunkPicture(file('Board.JPEG', 5_000_000, 'image/jpeg'), 'image/jpeg', photo)
    expect([made.name, made.type, made.size, photo.asked]).toEqual(['Board.jpg', 'image/jpeg', 3_500_000, ['3500x2333 image/jpeg', 'closed']])
    const drawing = by(9000, 300, () => 1000)
    const drawn = await shrunkPicture(file('Wide.png', 500, 'image/png'), 'image/png', drawing)
    expect([drawn.name, drawn.type, drawing.asked[0]]).toEqual(['Wide.png', 'image/png', '3500x117 image/png'])
    const heavy = await shrunkPicture(file('Photo.png', 5_000_000, 'image/png'), 'image/png', by(5000, 5000, (_, type) => (type === 'image/png' ? 4_000_000 : 900_000)))
    expect([heavy.name, heavy.type]).toEqual(['Photo.jpg', 'image/jpeg'])
  })

  test('stays as it is when it is small enough, no picture, or cannot be drawn here', async () => {
    const small = file('a.png', 10, 'image/png')
    expect(await shrunkPicture(small, 'image/png', by(100, 100, () => 1))).toBe(small)
    const text = file('a.md', 9_000_000, 'text/markdown')
    expect(await shrunkPicture(text, 'text/markdown', by(1, 1, () => 1))).toBe(text)
    const broken = file('b.png', 9_000_000, 'image/png')
    expect(await shrunkPicture(broken, 'image/png', { size: async () => Promise.reject(new Error('no picture')), write: async () => null })).toBe(broken)
    expect(await shrunkPicture(broken, 'image/png', by(9000, 9000, () => 9_000_000))).toBe(broken)
  })
})
