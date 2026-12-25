import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { LoadingRows, LoadingStatus } from '../LoadingState'

test('loading a list announces its label once and hides the placeholders from assistive technology', () => {
  const html = renderToStaticMarkup(<LoadingRows rows={4} label="Loading members" data-specs-skeleton="" />)
  expect(html.match(/role="status"/g)).toHaveLength(1)
  expect(html.match(/Loading members/g)).toHaveLength(1)
  expect(html).toContain('data-specs-skeleton=""')
  expect(html.split('aria-hidden="true"')[1]?.match(/motion-safe:animate-pulse/g)).toHaveLength(4)
})

test('an inline loader keeps the action label and marks the spinner as decorative', () => {
  const html = renderToStaticMarkup(<LoadingStatus data-draft-specs-loading="">Loading specs</LoadingStatus>)
  expect(html).toContain('role="status"')
  expect(html).toContain('Loading specs')
  expect(html).toContain('aria-hidden="true"')
  expect(html).toContain('motion-safe:animate-spin')
  expect(html).toContain('data-draft-specs-loading=""')
})
