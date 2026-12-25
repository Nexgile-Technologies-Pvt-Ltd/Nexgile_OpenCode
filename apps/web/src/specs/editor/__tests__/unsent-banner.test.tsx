/**
 * SPC-03 step 6: the banner of edits the server would not take. It says why (the document changed or the person's
 * role did, or they lost access to it) and offers Copy my unsent text and Dismiss.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { UnsentChangesBanner } from '../UnsentChangesBanner'
import { render, textOf } from '../../__tests__/fixtures'

describe('the unsent changes banner', () => {
  test('a document that changed, or a role that did', () => {
    const html = render(createElement(UnsentChangesBanner, { text: 'typed', onDismiss: () => undefined }))
    expect(textOf(html)).toContain('Some of your changes could not be saved because this document changed or your role changed.')
    expect(textOf(html)).toContain('Copy my unsent text')
    expect(html).toContain('data-unsent-banner="changed"')
    expect(html).toContain('role="alert"')
  })

  test('access lost: says so, and still offers the copy', () => {
    const html = render(createElement(UnsentChangesBanner, { text: 'typed', reason: 'noAccess', onDismiss: () => undefined }))
    expect(textOf(html)).toContain('You no longer have access to this document, so your last changes were not saved. Copy them before you leave this page.')
    expect(textOf(html)).toContain('Copy my unsent text')
    expect(textOf(html)).toContain('Dismiss')
    expect(html).toContain('data-unsent-banner="noAccess"')
  })

  test('#1116: words typed offline in a part that somebody removed: says so, and offers those words', () => {
    const html = render(createElement(UnsentChangesBanner, { text: 'typed', reason: 'removed', onDismiss: () => undefined }))
    expect(textOf(html)).toContain('While you were offline, somebody removed a part of this document that you were writing in, so your words there are not in it.')
    expect(textOf(html)).toContain('Copy my words')
    expect(textOf(html)).not.toContain('unsent')
  })
})
