import { expect, test } from 'bun:test'
import type { ChatMoveMark } from '@nexgile/core/types'
import type { MoveOrganisation } from '@nexgile/shared/chat-moves/to-cloud'
import en from '@nexgile/shared/i18n/locales/en.json'
import { firstPlace, placesOfMoves, targetsOf } from '../places'
import { BLOCK_WORDS, FILE_WORDS, PROBLEM_WORDS, STAYS_WORDS, STEP_WORDS } from '../words'

const move = (id: string, lastMessageId: string | undefined, at: number) => ({ id, at, lastMessageId, direction: 'to-cloud' }) as unknown as ChatMoveMark
const messages = [{ id: 'q1', timestamp: 10 }, { id: 'a1', timestamp: 12 }, { id: 'q2', timestamp: 20 }, { id: 'a2', timestamp: 25 }]
/** Two questions and two answers: a turn has the time of its first message. */
const turns = [{ timestamp: 10 }, { timestamp: 11 }, { timestamp: 20 }, { timestamp: 21 }]
const at = (...moves: ChatMoveMark[]) => [...placesOfMoves(moves, messages, turns, false)].map(([index, all]) => [index, all.map(one => one.id)])

test('the card of a move stands after the last message that both sides have (CLI-5)', () => {
  expect(placesOfMoves(undefined, messages, turns, false).size).toBe(0)
  expect(at(move('m', 'a1', 13))).toEqual([[1, ['m']]])
  expect(at(move('m', 'a2', 30))).toEqual([[3, ['m']]])
  // Written while it was sent: the card stays before it, whatever the time of the move is
  expect(at(move('m', 'a1', 40))).toEqual([[1, ['m']]])
  // Twice at one place, and once later
  expect(at(move('m1', 'a1', 13), move('m2', 'a1', 14), move('m3', 'a2', 26))).toEqual([[1, ['m1', 'm2']], [3, ['m3']]])
  // The message is gone: the time of the move
  expect(at(move('m', 'gone', 21))).toEqual([[3, ['m']]])
  expect(at(move('m', undefined, 5))).toEqual([[-1, ['m']]])
})

test('a card that belongs before what is shown comes with the earlier messages (CLI-5)', () => {
  const shown = turns.slice(2)
  expect(placesOfMoves([move('m', 'a1', 13)], messages, shown, true).size).toBe(0)
  expect([...placesOfMoves([move('m', 'a1', 13)], messages, shown, false).keys()]).toEqual([-1])
  expect([...placesOfMoves([move('m', 'a2', 30)], messages, shown, true).keys()]).toEqual([1])
})

const organisation = (id: string, more: Partial<MoveOrganisation> = {}): MoveOrganisation => ({ id, slug: id, name: id, workspaces: [], newWorkspaceUrl: null, repository: null, ...more })
const workspace = (id: string, hasRepository: boolean) => ({ id, name: id, state: 'running', hasRepository })

test('the workspace that has the repository is chosen first, then a new one with it, then any (CLI-5)', () => {
  const url = 'https://cloud.test/new'
  expect(firstPlace([])).toBeNull()
  expect(firstPlace([organisation('a')])).toBeNull()
  expect(firstPlace([organisation('a', { newWorkspaceUrl: url }), organisation('b', { workspaces: [workspace('w1', false)] })])).toBe('b/w1')
  expect(firstPlace([organisation('a', { newWorkspaceUrl: url })])).toBe('new:a')
  const known = organisation('b', { newWorkspaceUrl: url, repository: 'acme/shop' })
  expect(firstPlace([organisation('a', { workspaces: [workspace('w1', false)] }), known])).toBe('new:b')
  // It knows the repository, and this person may not make a workspace there
  expect(firstPlace([{ ...known, newWorkspaceUrl: null }, organisation('a', { workspaces: [workspace('w1', false)] })])).toBe('a/w1')
  expect(firstPlace([known, organisation('c', { workspaces: [workspace('w1', false), workspace('w2', true)] })])).toBe('c/w2')
  expect(targetsOf([known, organisation('c', { workspaces: [workspace('w2', true)] })])).toEqual([{ orgId: 'c', orgSlug: 'c', organisation: 'c', workspaceId: 'w2', workspace: 'w2' }])
})

test('every code has its sentence (CLI-5)', () => {
  const words = en as Record<string, string>
  for (const key of [PROBLEM_WORDS, STEP_WORDS, BLOCK_WORDS, STAYS_WORDS, FILE_WORDS].flatMap(all => Object.values(all))) expect(words[key], key).toBeTruthy()
})
