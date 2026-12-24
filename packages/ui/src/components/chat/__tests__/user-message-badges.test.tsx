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
