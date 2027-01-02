/** Whoever sends something and goes on to another page before the answer comes hears there that it was not done. */
import { expect, test } from 'bun:test'
import { ApiError, Unreachable } from '../../api/client.ts'
import { LeftBehind } from '../left-behind.ts'
import { addressAt } from './address-at.ts'

const no = (status = 409, code = 'conflict') => new ApiError(status, code, '', [], 'n-1')

function person() {
  const address = addressAt('areas/finance/inbox/1?within=7')
  const left = new LeftBehind(address, () => 'Book the refund')
  return { address, left, told: () => left.all.map(({ title, to, error }) => [title, to, error?.code ?? null]) }
}

test('a no, or that nobody knows it, is told on the next page, with the way back', () => {
  const { address, left, told } = person()
  const [first, second] = [left.sends('approvals.decide'), left.sends('approvals.decide')]
  address.go('areas/finance/runs')
  first(no())
  second(new Unreachable(true))
  expect(told()).toEqual([['Book the refund', 'areas/finance/inbox/1?within=7', 'conflict'], ['Book the refund', 'areas/finance/inbox/1?within=7', null]])
  left.drop(left.all[0]!.id)
  expect(told()).toHaveLength(1)
})

test('also to whoever opened the next entry, or came back meanwhile: the place that would have said it is a new one', () => {
  const { address, left, told } = person()
  const [first, second] = [left.sends('approvals.decide'), left.sends('approvals.decide')]
  address.go('areas/finance/inbox/2')
  first(no())
  address.go('areas/finance/inbox/1')
  second(no())
  expect(told()).toHaveLength(2)
})

test('whoever is still there reads it in its place: another search of the same page is no other page', () => {
  const { address, left, told } = person()
  const failed = left.sends('approvals.decide')
  address.go('areas/finance/inbox/1?within=30', { replace: true })
  address.go('areas/finance/inbox/1')
  failed(no())
  expect(told()).toEqual([])
})

test('nothing is told of what only looked, of what was broken off, and of a session that is over: every page says that', () => {
  const { address, left, told } = person()
  const quiet = (['connections.test', 'runs.use_computer', 'my_tours.keep', 'changes.see', 'files.go_on', 'mcp_servers.look_again', 'runs.program_again', 'rule_measures.go'] as const).map((route) => left.sends(route))
  const [aborted, signedOut] = [left.sends('approvals.decide'), left.sends('approvals.decide')]
  address.go('areas/finance/runs')
  for (const failed of quiet) failed(no())
  aborted(new DOMException('gone', 'AbortError'))
  signedOut(no(401, 'not_signed_in'))
  expect(told()).toEqual([])
})

test('what somebody deletes that is gone already is deleted, and any other answer to it is told', () => {
  const { address, left, told } = person()
  const [gone, other, changed] = [left.sends('releases.delete'), left.sends('releases.delete'), left.sends('secrets.drop')]
  address.go('areas/finance/runs')
  gone(no(404, 'not_found'))
  expect(told()).toEqual([])
  other(no())
  changed(no(404, 'not_found'))
  expect(told().map(([, , code]) => code)).toEqual(['conflict', 'not_found'])
})

test('the last three are kept, and whoever listens hears of each change', () => {
  const { address, left } = person()
  let heard = 0
  const off = left.subscribe(() => heard++)
  const all = Array.from({ length: 5 }, () => left.sends('runs.try_now'))
  address.go('areas/finance/runs')
  for (const failed of all) failed(no())
  expect([left.all.map(({ id }) => id), heard]).toEqual([[3, 4, 5], 5])
  off()
  left.drop(3)
  expect(heard).toBe(5)
})
