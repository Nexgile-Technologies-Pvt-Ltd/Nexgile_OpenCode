import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Notice } from '../page-parts'

test('a notice is brought into the window after a press: why something was not done, and what came of it (`answer-in-sight.ts`)', () => {
  expect(renderToStaticMarkup(<Notice>No</Notice>)).toStartWith('<div role="alert" class=')
  expect(renderToStaticMarkup(<Notice tone="info">Saved</Notice>)).toStartWith('<div role="status" data-press-result="" class=')
})
