import { expect, test } from 'bun:test'
import { openOf, pathTo, pathToTold, toldAsked, toldQuery } from '../asked.ts'

const read = (text: string) => new URLSearchParams(text)

test('the address says what is open, and what nobody knows counts as nothing', () => {
  expect([openOf(read('')), openOf(read('new=yes')), openOf(read('open=runs-fail')), openOf(read('open=')), openOf(read('open=new'))]).toEqual([{ kind: 'nothing' }, { kind: 'new' }, { kind: 'alert', alert: 'runs-fail' }, { kind: 'nothing' }, { kind: 'alert', alert: 'new' }])
  for (const open of [{ kind: 'nothing' }, { kind: 'new' }, { kind: 'alert', alert: 'a-1' }] as const) expect(openOf(read(pathTo('finance', open).split('?')[1] ?? ''))).toEqual(open)
  expect(pathTo('büro & co', { kind: 'nothing' })).toBe('areas/b%C3%BCro%20%26%20co/alerts')
})

test('what somebody looks for comes back from its address, and nothing else is asked', () => {
  const asked = { search: 'orders & more', alert: 'runs-fail', state: 'now', after: 'x_1' }
  expect(toldAsked(read(pathToTold('finance', asked).split('?')[1]!))).toEqual(asked)
  expect(toldQuery(asked)).toEqual({ search: 'orders & more', alert: 'runs-fail', state: 'now', after: 'x_1', limit: 50 })
  expect(toldQuery(toldAsked(read('state=soon&alert=A%20B')))).toEqual({ limit: 50 })
  // the fields of the page show it, and the route takes no longer word
  expect(toldAsked(read(`state=soon&search=${'x'.repeat(300)}`))).toEqual({ search: 'x'.repeat(200), alert: '', state: '', after: '' })
  expect(pathToTold('finance')).toBe('areas/finance/alerts/told')
})
