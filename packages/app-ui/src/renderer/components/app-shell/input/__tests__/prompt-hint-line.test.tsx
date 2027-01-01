/**
 * EVR-6: what a hint puts into the text, and what of it is sent. The line itself, its pause and its buttons are in the
 * browser tests (apps/web/e2e/prompt-hints.e2e.ts and apps/electron/e2e/prompt-hints.e2e.ts).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TFunction } from 'i18next'
import { promptHintFor } from '@nexgile/shared/prompt-hints'
import en from '@nexgile/shared/i18n/locales/en.json'
import { forgetPromptHints, PromptHintLine, withoutEmptyFormLines, withPromptForm } from '../PromptHintLine'

const t = ((key: string) => (en as Record<string, string>)[key] ?? key) as unknown as TFunction
const formFor = (message: string) => withPromptForm(t, message, promptHintFor(message)!)

afterEach(forgetPromptHints)

describe('the form', () => {
  test('goes below the message, with the caret behind the first question', () => {
    const { text, caret } = formFor('fix login  ')
    expect(text).toBe('fix login\n\nWhat goes wrong: \nWhat should happen instead: \nWhere: ')
    expect(text.slice(0, caret)).toBe('fix login\n\nWhat goes wrong: ')
  })

  test('has the words of the kind of task', () => {
    expect(formFor('improve the search').text).toBe('improve the search\n\nHow to tell that it is better: \nWhere: \nHow to check it: ')
    expect(formFor('add dark mode').text).toBe('add dark mode\n\nWhat it should do: \nWhere: \nHow to check it: ')
    expect(formFor('change the text on the start page').text).toBe('change the text on the start page\n\nWhat should be different: \nHow to check it: ')
    expect(formFor('write tests').text).toBe('write tests\n\nWhat to test: \nCases that matter: ')
  })
})

describe('what is sent', () => {
  test('the lines that nobody filled in stay behind', () => {
    const { text } = formFor('fix login')
    expect(withoutEmptyFormLines(text.replace('Where: ', 'Where: login.ts'))).toBe('fix login\n\nWhere: login.ts')
    expect(withoutEmptyFormLines(text)).toBe('fix login')
  })

  test('a message that never had a form is sent as it was written, also when it holds the same words', () => {
    const own = 'Where:\n\nWhat goes wrong:\n  '
    expect(withoutEmptyFormLines(own)).toBe(own)
  })

  test('after a form, only its own lines are taken out', () => {
    formFor('write tests')
    expect(withoutEmptyFormLines('a\n\nWhere:\n\nWhat to test:\nb\n')).toBe('a\n\nWhere:\n\nb')
  })
})

test('turned off there is no element at all', () => {
  const line = { text: 'fix login', box: { current: null }, onInsert() {}, onFocusBox() {}, onTurnOff() {} }
  expect(renderToStaticMarkup(createElement(PromptHintLine, { ...line, on: false }))).toBe('')
  // On, but nobody has typed: the place where the words will be read out, and nothing in it
  expect(renderToStaticMarkup(createElement(PromptHintLine, { ...line, on: true }))).not.toContain('button')
})
