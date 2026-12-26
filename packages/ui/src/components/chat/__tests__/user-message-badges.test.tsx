/** A mention's chip in a sent message: the icon the composer shows, an emoji as text and a picture as an image. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContentBadge } from '@nexgile/core'
import { TooltipProvider } from '../../tooltip'
import { UserMessageBubble } from '../UserMessageBubble'

const render = (iconDataUrl?: string) => {
  const badge: ContentBadge = { type: 'skill', label: 'Late form', rawText: '[skill:late-form]', start: 0, end: 17, iconDataUrl }
  return renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(UserMessageBubble, { content: '[skill:late-form] for Kofi', badges: [badge] })))
}

describe('the icon of a mention in a sent message', () => {
  test('an emoji is text: no image is asked for', () => {
    const html = render('emoji:📝')
    expect(html).toContain('>📝</span>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('emoji:')
  })

  test('a picture is an image', () => {
    expect(render('data:image/png;base64,AAAA')).toContain('<img src="data:image/png;base64,AAAA"')
  })
})

describe('a context badge', () => {
  const context = (fields: Partial<ContentBadge>) => {
    const badge: ContentBadge = { type: 'context', label: 'x', rawText: '<context>', start: 0, end: 9, ...fields }
    return renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(UserMessageBubble, { content: '<context>', badges: [badge] })))
  }

  test('says its label in full on hover: the badge cuts a long one', () => {
    const label = 'codebase: how is the lifecycle of a thing stored (8 snippets)'
    expect(context({ collapsedLabel: label })).toContain(`title="${label}"`)
  })

  test('says why a context was not added', () => {
    expect(context({ collapsedLabel: '#folder docs not added', detail: 'Folder not found: /work/docs' }))
      .toContain('title="#folder docs not added\nFolder not found: /work/docs"')
  })
})
