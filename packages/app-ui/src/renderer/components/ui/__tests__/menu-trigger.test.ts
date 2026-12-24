import { describe, expect, test } from 'bun:test'
import { hashTrigger, isInputMethodKey, mentionTrigger, slashTrigger } from '../menu-trigger'

describe('what is searched after @, # and /', () => {
  test('a name in any script', () => {
    expect(mentionTrigger('@翡翠')).toEqual({ start: 0, query: '翡翠' })
    expect(mentionTrigger('open @résumé.md')).toEqual({ start: 5, query: 'résumé.md' })
    expect(mentionTrigger('(@отчёт за июнь')).toEqual({ start: 1, query: 'отчёт за июнь' })
    expect(hashTrigger('bug #缺陷')).toEqual({ start: 4, query: '缺陷' })
    expect(slashTrigger('/订单:检查')).toEqual({ start: 0, query: '订单:检查' })
  })

  test('Chinese and Japanese are written without spaces: a mention follows a character or its punctuation', () => {
    expect(mentionTrigger('请看@Order')).toEqual({ start: 2, query: 'Order' })
    expect(mentionTrigger('好的，@Order')).toEqual({ start: 3, query: 'Order' })
    expect(mentionTrigger('これを@a')).toEqual({ start: 3, query: 'a' })
  })

  test('the punctuation after a mention ends it', () => {
    expect(mentionTrigger('请看@Order，然后')).toBeNull()
    expect(mentionTrigger('see @Order, then')).toBeNull()
  })

  test('an email address opens nothing', () => {
    expect(mentionTrigger('mail li.qiang@shop')).toBeNull()
    expect(mentionTrigger('写给 li.qiang@shop')).toBeNull()
  })

  test('the last @ counts; nothing is searched without one', () => {
    expect(mentionTrigger('@a @b')).toEqual({ start: 3, query: 'b' })
    expect(mentionTrigger('hello')).toBeNull()
    expect(mentionTrigger('@')).toEqual({ start: 0, query: '' })
  })

  test('the number of an issue is no label', () => {
    expect(hashTrigger('fix #123')).toBeNull()
    expect(hashTrigger('fix #')).toEqual({ start: 4, query: '' })
    expect(hashTrigger('fix #2fa')).toEqual({ start: 4, query: '2fa' })
    expect(hashTrigger('a#b')).toBeNull()
  })
})

test('Enter that chooses a Chinese character is not the menu\'s', () => {
  expect(isInputMethodKey({ isComposing: true, keyCode: 13 })).toBe(true)
  expect(isInputMethodKey({ isComposing: false, keyCode: 229 })).toBe(true)
  expect(isInputMethodKey({ isComposing: false, keyCode: 13 })).toBe(false)
})
