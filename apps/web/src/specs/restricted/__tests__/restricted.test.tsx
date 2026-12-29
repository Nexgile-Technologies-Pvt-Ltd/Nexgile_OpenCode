/**
 * TRC-9 on the web, drawn from their data: the question before a text from restricted sources goes on, the texts that wait for their
 * person, and the mark of a document. Then the tab's client, which asks and sends the same request again with the answer. The three
 * choices at work are in `e2e/specs/specs-restricted-sources.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError, RESTRICTED_WAYS, type DocumentMark as Mark, type DocumentRestricted, type HeldText, type PlatformClient, type RestrictedQuestion } from '@nexgile/platform-client'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { isHandledBySession } from '../../../shell/errors'
import { askingClient, restrictedQuestionOf, setRestrictedAsker, type RestrictedAnswer } from '../../../shell/restricted-ask'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DocumentMarkView } from '../DocumentMark'
import { HeldTextsView, OutcomeView } from '../HeldTexts'
import { decideInParts, outcomeOf, removalProblem, restsOn, WAYS } from '../model'
import RestrictedDialog from '../RestrictedDialog'

const sources = (over: Partial<Mark> = {}): Mark => ({ files: 1, label: null, limited: true, readers: 5, people: 23, mark: 'a'.repeat(64), ...over })
const question = (way: RestrictedQuestion['way'], over: Partial<Mark> = {}): RestrictedQuestion => ({ reason: 'restricted_sources', way, sources: sources(over) })
const held = (id: string, over: Partial<HeldText> = {}): HeldText => {
  const { mark: _mark, ...counts } = sources()
  return {
    id, origin: 'chat', chatId: 'chat', messageId: 'message', jobId: null, by: null, tool: 'suggest_spec_change', arguments: { document: 'd1', kind: 'replace', text: 'Within 30 days.' }, texts: [],
    document: { id: 'd1', title: 'Requirements', specSlug: 'paying' }, sources: counts, files: [{ id: 'f1', name: 'contract.pdf' }], names: [], closed: false, mayLeaveOut: true, state: 'waiting', result: null,
    createdAt: '2026-12-23T08:00:00.000Z', expiresAt: '2027-01-22T08:00:00.000Z', decidedAt: null, ...over,
  }
}

describe('what a text rests on', () => {
  const says = (over: Partial<Mark>, audience: Parameters<typeof restsOn>[1] = 'project') => restsOn(sources(over), audience, en, 'en').join(' ')

  test('how many people may read it, of the project, the organisation or a list, and the strictest label', () => {
    expect(says({})).toBe('This text rests on a file that 5 of the 23 people of this project may read.')
    expect(says({ files: 2, people: 1200 }, 'organisation')).toBe('This text rests on 2 files. 5 of the 1,200 people of this organisation may read all of them.')
    expect(says({}, 'list')).toBe('This text comes from a file that 5 of the 23 people who may open the list may read.')
    expect(says({ label: 'Confidential' })).toEndWith('Strictest label: Confidential.')
    expect(says({ limited: false, readers: null, label: 'Confidential' })).toBe('This text rests on a file with a confidentiality label. Strictest label: Confidential.')
    // the file's source tells nobody, or the file is gone
    expect(says({ readers: 0 })).toBe('This text rests on a file that nobody here may read now.')
    expect(says({ files: 2, readers: 0 })).toBe('This text rests on 2 files. Nobody here may read all of them now.')
    // who may read is not known (a source that is gone), and nothing holds any more
    expect(says({ readers: null })).toBe('This text rests on a source that not everybody may read.')
    expect(says({ limited: false, readers: null })).toBe('Everybody may read the files by now.')
  })
})

/** Stands for the settings' dialog, which draws itself into the page. */
const Frame = ({ title, description, actions }: SettingsDialogProps) => <form><h2>{title}</h2>{description}{actions}</form>

describe('the question', () => {
  const draw = (way: RestrictedQuestion['way'], over: Partial<Mark> = {}) => textOf(render(<RestrictedDialog question={question(way, over)} onAnswer={() => {}} Frame={Frame} />))

  test('for a text of the agent has the three choices of the plan', () => {
    const text = draw('text')
    for (const words of ['This text rests on a file that 5 of the 23 people of this project may read.', 'Send anyway', "Leave out this source's content", 'Cancel', 'The audit log keeps your choice, without the names of the files.']) expect(text).toContain(words)
    expect(draw('text', { files: 3 })).toContain("Leave out these sources' content")
  })

  test('before a document leaves the project can only be answered with yes or no, and says who can read it then', () => {
    for (const way of RESTRICTED_WAYS) {
      const text = draw(way)
      expect(text).toContain(en(WAYS[way].go))
      expect(text).toContain(en(WAYS[way].then))
      expect(text).toContain('Cancel')
      expect(text).not.toContain('Leave out')
    }
  })
})

describe('the texts that wait', () => {
  const draw = (texts: HeldText[], over: Partial<Parameters<typeof HeldTextsView>[0]> = {}) => render(<HeldTextsView texts={texts} busy={false} problem={null} onDecide={() => {}} {...over} />)

  test('each says what would be written, on what it rests and until when it waits; the person sees the names of files they may read', () => {
    const html = draw([held('one')])
    const text = textOf(html)
    for (const words of ['1 text from restricted sources waits for your answer', 'Requirements', 'Within 30 days.', '5 of the 23 people', 'Files that you may read: contract.pdf', 'It waits until Jan 22, 2027.', 'Send anyway', "Leave out this source's content", 'Cancel']) expect(text).toContain(words)
    expect(html).not.toContain('data-held-all=')
  })

  test('a program and an automation cannot write again: without Leave out, also for all of them', () => {
    const program = held('two', { origin: 'program', by: 'Claude Code', mayLeaveOut: false, files: [] })
    const html = draw([held('one'), program], { isPage: true })
    expect(html.match(/data-held-leave-out=/g)).toHaveLength(1)
    expect(html).toContain('data-held-all-send=')
    expect(html).not.toContain('data-held-all-leave-out=')
    expect(textOf(html)).toContain('From the program Claude Code')
    expect(draw([held('one'), held('three')])).toContain('data-held-all-leave-out=')
  })

  test('names a file of its sources, not the id of the file', () => {
    // everything that goes out is there to be read: the reason of a suggestion too, and the end of a long text
    const long = textOf(draw([held('one', { arguments: { document: 'd1', text: `${'word '.repeat(1000)}the end`, note: 'As the memo says', requestId: 'r-12345678' } })]))
    for (const words of ['the end', 'Reason', 'As the memo says']) expect(long).toContain(words)
    expect(long).not.toContain('r-12345678')
    const text = textOf(draw([held('one', { arguments: { document: 'd1', sources: [{ quote: 'Within 30 days', fileId: 'f1' }, { quote: 'or later', fileId: 'f9' }] } })]))
    expect(text).toContain('File: contract.pdf')
    expect(text).not.toContain('f1')
    // one that the person may not read has no name here
    expect(text).toContain('File id: f9')
  })

  test('#1123: an id that stands for something with a name is said by that name', () => {
    const [plan, tax, other] = ['01a2b0d9-fccf-7535-a4bf-282d650239f4', '01a2b0da-6311-77bd-a5ee-b88eb8630f44', '01a2b0da-6314-73e7-a083-780456c58ce0']
    const args = { plan: plan.toUpperCase(), reasons: [{ difference: tax, reason: 'The bill rounds each line.' }, { difference: other, reason: 'Nobody knows.' }] }
    const text = textOf(draw([held('one', { tool: 'propose_difference_reasons', arguments: args, names: [{ id: plan, name: 'Old shop to new shop' }, { id: tax, name: 'Tax' }] })]))
    for (const words of ['Old shop to new shop', 'Difference: Tax', `Difference: ${other}`]) expect(text).toContain(words)
    expect(text).not.toContain(tax)
  })

  test('#1112: the differences between a copy and its document are read in their words', () => {
    const copy = '01a2b33c-7a26-7111-af89-fcefc5a8613b'
    const args = { document: 'd1', copy, variant: 'NORD', suggest: [{ id: '1k6vgik', names: [] }, { id: 'x81', names: ['Longest name'] }] }
    const names = [{ id: copy, name: 'Looking after the catalogue' }, { id: '1k6vgik', name: '+ Print the article number.' }, { id: 'x81', name: '50 characters → 80 characters' }]
    const text = textOf(draw([held('one', { tool: 'suggest_from_copy', arguments: args, names })]))
    for (const words of ['Looking after the catalogue', 'NORD', 'Differences to suggest', 'Difference: + Print the article number.', 'Names of its values: –', 'Difference: 50 characters → 80 characters', '- Longest name']) expect(text).toContain(words)
    for (const id of [copy, '1k6vgik', 'x81']) expect(text).not.toContain(id)
  })

  test('one whose file the person cannot open any more is not shown and cannot be sent, also not with all of them', () => {
    const html = draw([held('one', { closed: true, arguments: null, files: [] }), held('two')])
    expect(textOf(html)).toContain('You cannot open a file any more')
    expect(html.match(/data-held-words=/g)).toHaveLength(1)
    expect(html.match(/data-held-send=/g)).toHaveLength(1)
    expect(html.match(/data-held-cancel=/g)).toHaveLength(2)
    expect(html).not.toContain('data-held-all-send=')
  })

  test('on their own page the list says that nothing waits; under a chat it is not there', () => {
    expect(textOf(draw([], { isPage: true }))).toContain('No text waits for your answer.')
    expect(draw([])).toBe('')
  })

  test('after the choice one sentence says what became of all of them, and why one could not be written', () => {
    const texts = [held('a', { state: 'sent' }), held('b', { state: 'sent' }), held('c', { state: 'failed', result: { code: 'not_found', text: 'The document is gone.' } }), held('d', { state: 'waiting', result: null })]
    expect(outcomeOf(texts, en, 'en')).toEqual({ said: '2 texts were sent. 1 text could not be written. 1 text could not be sent now. It still waits: try again.', failed: [{ why: 'The document is gone.', id: 'c' }] })
    // its words are gone on the server: they stand under the reason, to be copied
    const shown = textOf(render(<OutcomeView outcome={outcomeOf(texts, en, 'en')} before={texts.map((text) => ({ ...text, state: 'waiting' as const }))} />))
    expect(shown).toContain('The document is gone.')
    expect(shown).toContain('What was not written')
    expect(shown.split('Within 30 days.')).toHaveLength(2)
  })
})

describe('the mark of a document', () => {
  const draw = (over: Partial<DocumentRestricted> = {}) => render(<DocumentMarkView restricted={{ mark: sources(), mayRemove: false, removed: null, ...over }} onRemove={async () => {}} />)

  test('says the strictest label, or that it is internal; only who may gets the button', () => {
    expect(textOf(draw())).toContain('Rests on restricted sources: Internal, restricted')
    expect(textOf(draw({ mark: sources({ label: 'Confidential' }) }))).toContain('Rests on restricted sources: Confidential')
    expect(draw()).not.toContain('data-document-mark-remove=')
    expect(draw({ mayRemove: true })).toContain('data-document-mark-remove=')
    expect(draw({ mark: null })).toBe('')
  })

  test('taken away: who did it, when and why', () => {
    expect(textOf(draw({ mark: null, mayRemove: true, removed: { personName: null, reason: 'Written anew.', at: '2026-12-23T08:00:00.000Z' } }))).toBe('Unnamed member removed the mark for restricted sources on Dec 23, 2026: Written anew.')
    expect(removalProblem(new PlatformApiError({ status: 409, code: 'stale', message: 'x' })).key).toBe('specs.restricted.mark.stale')
  })
})

describe('the client of the tab', () => {
  afterEach(() => setRestrictedAsker(null))
  const refusal = (mark: string, way: RestrictedQuestion['way'] = 'share') => new PlatformApiError({ status: 409, code: 'confirmation_required', message: 'x', details: { ...question(way, { mark }) } })
  /** Refuses with these marks in turn, then answers. */
  const clientOf = (...refusals: unknown[]) => {
    const seen: Array<Record<string, unknown>> = []
    const call = async (id: string, input?: Record<string, unknown>) => {
      seen.push({ id, ...input })
      const error = refusals.shift()
      if (error) throw error
      return 'done'
    }
    return { seen, client: askingClient({ call, download: call } as unknown as PlatformClient) as unknown as Record<'call' | 'download', (id: string, input?: unknown, opts?: unknown) => Promise<unknown>> }
  }
  const answering = (...answers: RestrictedAnswer[]) => {
    const asked: RestrictedQuestion[] = []
    setRestrictedAsker(async (q) => {
      asked.push(q)
      return answers.shift()!
    })
    return asked
  }

  test('sends the same request with the mark that the person was told of, in the body or the query, and asks again about another one', async () => {
    const asked = answering('send', 'send', 'send')
    const { seen, client } = clientOf(refusal('1'.repeat(64)), refusal('2'.repeat(64)))
    expect(await client.call('specs.shares.put', { body: { role: 'viewer' } })).toBe('done')
    expect(asked.map((q) => q.sources.mark[0])).toEqual(['1', '2'])
    expect(seen.map((s) => s.body)).toEqual([{ role: 'viewer' }, { role: 'viewer', acceptRestricted: '1'.repeat(64) }, { role: 'viewer', acceptRestricted: '2'.repeat(64) }])
    const file = clientOf(refusal('3'.repeat(64)))
    await file.client.download('specs.archives.spec', { query: {} })
    expect(file.seen[1]!.query).toEqual({ acceptRestricted: '3'.repeat(64) })
  })

  test('Leave out is another answer; after Cancel nothing is sent and the page says nothing about it', async () => {
    answering('leave_out', 'cancel')
    const { seen, client } = clientOf(refusal('1'.repeat(64), 'text'))
    await client.call('specs.agentChats.apply', { body: { proposalId: 'p1' } })
    expect(seen[1]!.body).toEqual({ proposalId: 'p1', leaveOutRestricted: true })
    const error = refusal('1'.repeat(64))
    const canceled = clientOf(error)
    await expect(canceled.client.call('specs.shares.put', { body: {} })).rejects.toBe(error)
    expect(canceled.seen).toHaveLength(1)
    expect(isHandledBySession(error)).toBe(true)
  })

  test('a request that is sent again with its key keeps its answer; any other refusal goes to the page as it is', async () => {
    const asked = answering('send')
    const lost = new Error('network')
    const { seen, client } = clientOf(refusal('1'.repeat(64)), lost)
    await expect(client.call('specs.exports.create', { body: {} }, { idempotencyKey: 'k1' })).rejects.toBe(lost)
    expect(await client.call('specs.exports.create', { body: {} }, { idempotencyKey: 'k1' })).toBe('done')
    expect(asked).toHaveLength(1)
    expect(seen.at(-1)!.body).toEqual({ acceptRestricted: '1'.repeat(64) })
    const other = new PlatformApiError({ status: 409, code: 'confirmation_required', message: 'x', details: { kind: 'delete' } })
    expect(restrictedQuestionOf(other)).toBeNull()
    await expect(clientOf(other).client.call('specs.agentChats.apply', { body: {} })).rejects.toBe(other)
  })
})

describe('QAL (#1865): "Send all" with more texts than one request takes', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)
  const server = (refuses = -1) => {
    const asked: number[] = []
    const decide = (part: string[]) => {
      asked.push(part.length)
      return asked.length - 1 === refuses ? Promise.reject(new Error('refused')) : Promise.resolve({ texts: part.map((id) => held(id, { state: 'sent' })), jobIds: [`job-${asked.length}`] })
    }
    return { asked, decide }
  }

  test('sends them all, fifty at a time', async () => {
    for (const [size, parts] of [[1, [1]], [50, [50]], [51, [50, 1]], [120, [50, 50, 20]]] as const) {
      const { asked, decide } = server()
      const { decision, error } = await decideInParts(ids(size), decide)
      expect([decision.texts.map((text) => text.id), decision.jobIds.length, error, asked]).toEqual([ids(size), parts.length, null, [...parts]])
    }
  })

  test('a refusal in the middle: what was decided before it is said, and nothing is sent after it', async () => {
    const { asked, decide } = server(1)
    const { decision, error } = await decideInParts(ids(150), decide)
    expect([decision.texts.length, (error as Error).message, asked]).toEqual([50, 'refused', [50, 50]])
  })
})
