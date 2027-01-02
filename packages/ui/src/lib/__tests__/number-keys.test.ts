import { afterAll, expect, test } from 'bun:test'
import { numberKeys } from '../number-keys'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36'
const kept = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!
const on = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true })
afterAll(() => { Object.defineProperty(globalThis, 'navigator', kept) })
const keys = (...given: Parameters<typeof numberKeys>): string => numberKeys(...given).inputMode

test('an iPhone gets keys with a minus where a number may be below zero', () => {
  on(IPHONE)
  expect([keys(), keys({ isWhole: true }), keys({ least: null }), keys({ least: '' }), keys({ least: '-0.01' }), keys({ least: -5, isWhole: true })]).toEqual(Array(6).fill('text'))
  expect([keys({ least: 0 }), keys({ least: '0.00' }), keys({ least: '1' }), keys({ least: 0, isWhole: true })]).toEqual(['decimal', 'decimal', 'decimal', 'numeric'])
})

test('every other device keeps the keys for numbers', () => {
  for (const one of [IPAD, ANDROID, '']) {
    on(one)
    expect([one, keys(), keys({ isWhole: true }), keys({ least: -5 })]).toEqual([one, 'decimal', 'numeric', 'decimal'])
  }
})

test('the field says what it takes, and its minus stands on the left in every language', () => {
  on(IPHONE)
  expect(numberKeys()).toEqual({ inputMode: 'text', dir: 'ltr', 'data-takes-number': '' })
})
