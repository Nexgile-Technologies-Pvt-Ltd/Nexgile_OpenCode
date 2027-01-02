import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Notice, TextField } from '../page-parts'

test('a notice is brought into the window after a press: why something was not done, and what came of it (`answer-in-sight.ts`)', () => {
  expect(renderToStaticMarkup(<Notice>No</Notice>)).toStartWith('<div role="alert" class=')
  expect(renderToStaticMarkup(<Notice tone="info">Saved</Notice>)).toStartWith('<div role="status" data-press-result="" class=')
})

test('a form of one field reads out what went wrong: its button keeps the focus, so nobody would hear of it', () => {
  const field = (more: { tellsError?: boolean }) => renderToStaticMarkup(<TextField id="name" label="Name" error="Not saved" {...more} />)
  expect(field({ tellsError: true })).toContain('<p id="name-error" role="alert"')
  expect(field({})).toContain('<p id="name-error" class=')
})
