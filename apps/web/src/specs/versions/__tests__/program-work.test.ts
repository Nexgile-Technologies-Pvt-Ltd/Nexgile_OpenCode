/**
 * What a program changed without a press (#1865): which lines of **What happened** offer Take back, and what the dialog and the page say. The
 * dialog in a browser: `e2e/specs/specs-program-work.e2e.ts`; the server: `work-items/__tests__/program-work.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { ProgramWork, ProgramWorkItem, SpecActivityEntry } from '@nexgile/platform-client'
import { formatList } from '../../../format'
import { en } from '../../__tests__/fixtures'
import { doneWords, itemLines, piecesOf, programOf, splitWork, whenKey } from '../program-work-model'

const NOW = Date.parse('2026-12-29T12:00:00.000Z')
const [OLIVIA, MIA] = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2']
let n = 0
const minutes = (ago: number) => new Date(NOW - ago * 60_000).toISOString()
const line = (ago: number, over: Partial<SpecActivityEntry> = {}): SpecActivityEntry => ({
  id: String(++n), verb: 'specs.work_item.updated', objectType: 'work_item', objectId: 'i', source: 'mcp', sourceRef: null, chainDepth: 0, actorUserId: OLIVIA, data: {}, at: minutes(ago), ...over,
})
const offered = (entries: SpecActivityEntry[]) => [...piecesOf(entries, NOW)].map(([id, state]) => [entries.findIndex((e) => e.id === id), state])
const t = (key: string, values?: Record<string, string | number>) => en(key, values)
const list = (names: string[]) => formatList(names, { locale: 'en' })
const item = (over: Partial<ProgramWorkItem>): ProgramWorkItem => ({ id: OLIVIA, key: 'PAY-1', title: 'Pay', back: [], stays: [], ...over })
const work = (items: ProgramWorkItem[], over: Partial<ProgramWork> = {}): ProgramWork => ({ source: 'mcp', programName: 'Claude Code', userId: OLIVIA, userName: 'Olivia', from: minutes(20), until: minutes(10), items, more: false, ...over })

describe('which lines offer it', () => {
  test('one for a piece of work, its newest, until half an hour of quiet', () => {
    expect(offered([line(0), line(10), line(40), line(71), line(72)])).toEqual([[0, 'offered'], [3, 'offered']])
  })

  test('each program and each person have their own, also between each other', () => {
    expect(offered([line(0), line(1, { actorUserId: MIA }), line(2), line(3, { source: 'automation', sourceRef: 'automation:a' }), line(4, { source: 'automation', sourceRef: 'automation:b' }), line(5, { source: 'api' }), line(6, { source: 'agent' }), line(7, { actorUserId: MIA })]))
      .toEqual([[0, 'offered'], [1, 'offered'], [3, 'offered'], [4, 'offered'], [5, 'offered'], [6, 'offered']])
  })

  test("not a person's own, not what is about something else or gone, not after 30 days", () => {
    expect(offered([line(0, { source: 'person' }), line(1, { source: 'github' }), line(2, { source: 'system' }), line(3, { objectType: 'spec_document' }), line(4, { verb: 'specs.work_item.commented' }), line(5, { verb: 'specs.work_item.deleted' }), line(31 * 24 * 60)])).toEqual([])
  })

  test('says so where it was taken back; what the program did later is offered again', () => {
    const back = (data: Record<string, unknown>) => line(5, { source: 'person', verb: 'specs.work_items.taken_back', objectType: 'spec_project', data: { from_source: 'mcp', from_user_id: OLIVIA, work_from: minutes(20), work_until: minutes(10), ...data } })
    const pieces = [line(10), line(20), line(60)]
    expect(offered([back({}), ...pieces])).toEqual([[1, 'taken'], [3, 'offered']])
    // it went on while the dialog was open
    expect(offered([line(1), back({}), ...pieces])).toEqual([[0, 'offered'], [4, 'offered']])
    // of somebody else's, of another program, or not all of it
    for (const data of [{ from_user_id: MIA }, { from_source: 'api' }, { more: true }, { work_from: undefined }]) expect(offered([back(data), ...pieces])).toEqual([[1, 'offered'], [3, 'offered']])
  })
})

describe('what is said', () => {
  test('of a program: its own name, or what it is', () => {
    expect([programOf(work([]), t), programOf(work([], { source: 'automation', programName: 'Tidy' }), t), programOf(work([], { source: 'automation', programName: null }), t), programOf(work([], { source: 'api', programName: null }), t), programOf(work([], { programName: null }), t), programOf(work([], { source: 'agent', programName: null }), t)])
      .toEqual(['Claude Code', 'The automation “Tidy”', 'An automation', 'A script', 'A coding agent', 'An agent'])
  })

  test('of an item: what goes back, what stays and why', () => {
    const both = item({ back: ['title', 'dueDate', 'model'], stays: ['priority'], reason: 'used' })
    expect(itemLines(both, t, list)).toEqual(['Again as before: Title, Due date, and Model', 'Stays: Priority. Somebody has changed it since.'])
    expect(itemLines(item({ stays: ['purpose', 'phase'], reason: 'gone' }), t, list)).toEqual(['Stays: Purpose and Phase. What it was before is not there any more.'])
    expect(itemLines(item({ stays: ['title'], reason: 'elsewhere' }), t, list)).toEqual(['Stays: Title. tasks.md or its ticket sets it.'])
    expect((['deleted', 'canceled', 'stays'] as const).map((made) => itemLines(item({ made }), t, list))).toEqual([['The program made it: it is deleted.'], ['The program made it: it is canceled.'], ['The program made it, and somebody uses it now.']])
  })

  test('after the press: how many, and how many stay', () => {
    const [back, stay] = [item({ back: ['title'] }), item({ stays: ['title'], reason: 'used' })]
    expect(splitWork([back, stay, item({ made: 'deleted' }), item({ made: 'stays' })]).stay.length).toBe(2)
    expect(doneWords(work([back]), t)).toBe('1 work item is as it was before.')
    expect(doneWords(work([back, item({ made: 'canceled' }), stay]), t)).toBe('2 work items are as they were before. 1 stays as it is.')
    expect(doneWords(work([item({ back: ['title'], stays: ['priority'], reason: 'used' }), stay]), t)).toBe('1 work item is as it was before. Some fields stay as they are. 1 stays as it is.')
    expect(doneWords(work([stay]), t)).toBe('Nothing was taken back: somebody has changed all of it since.')
  })

  test('the time once when all of it was within a minute', () => {
    const said = (until: string, person: boolean) => t(whenKey('6:42 PM', until, person), { program: 'Claude Code', person: 'Olivia', day: 'Dec 29', from: '6:42 PM', until })
    expect(said('6:42 PM', true)).toBe('Claude Code worked for Olivia on Dec 29 at 6:42 PM. Comments and links that it added stay.')
    expect(said('6:50 PM', true)).toBe('Claude Code worked for Olivia on Dec 29, from 6:42 PM to 6:50 PM. Comments and links that it added stay.')
    expect(said('6:42 PM', false)).toBe('Claude Code worked on Dec 29 at 6:42 PM. Comments and links that it added stay.')
  })
})
