/** A text from outside on the page: nothing in it can hide, and a name that runs from right to left keeps its place in the sentence. */
import { expect, test } from 'bun:test'
import { visible } from '../outside.ts'

const NAME = 'مريم 12'

test('a name in Arabic is held together, each line for itself, and every other text stays as it is', () => {
  expect(visible('Anna Müller 12')).toBe('Anna Müller 12')
  expect(visible(NAME)).toBe(`\u2068${NAME}\u2069`)
  // an end of a line ends what a sign before it held together
  expect(visible(`${NAME}\n${NAME}`)).toBe(`\u2068${NAME}\u2069\n\u2068${NAME}\u2069`)
})

test('a sentence with such a name can go through here a second time', () => {
  const sentence = `Anna pays “${visible(NAME)}” 12.50 EUR`
  expect(visible(sentence)).toBe(sentence)
  expect(visible(visible(NAME))).toBe(visible(NAME))
  expect(visible(`${sentence}, says \u202ehidden`)).toBe(`${sentence}, says [U+202E]hidden`)
})

test('who writes these signs into a name hides nothing with them: without letters from the right they are written out, and so is what stands between them', () => {
  expect(visible('a \u2068b\u2069 c')).toBe('a [U+2068]b[U+2069] c')
  expect(visible('\u2068a')).toBe('[U+2068]a')
  expect(visible(`\u2068${NAME}\u202e\u2069`)).toBe(`\u2068${NAME}[U+202E]\u2069`)
})
