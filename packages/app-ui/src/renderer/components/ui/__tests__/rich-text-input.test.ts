import { describe, it, expect } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isEscapeDuringComposition, renderBadgeHTML, RichTextInput, textToHTML } from '../rich-text-input'
import { sourceIconCache } from '../../../lib/icon-cache'

it('merges caller sizing styles without dropping the default editor line-height', () => {
  const html = renderToStaticMarkup(createElement(RichTextInput, {
    value: 'Draft', onChange: () => {}, style: { maxHeight: 180 },
  }))
  expect(html).toContain('line-height:1.25')
  expect(html).toContain('max-height:180px')
})

it('allows an explicit caller line-height override', () => {
  const html = renderToStaticMarkup(createElement(RichTextInput, {
    value: 'Draft', onChange: () => {}, style: { lineHeight: 1.5 },
  }))
  expect(html).toContain('line-height:1.5')
})

it('draws words that are still being understood after the text, not as a part of it, and no placeholder over them (EVR-3)', () => {
  const draw = (props: { value: string; pending?: string }) => renderToStaticMarkup(createElement(RichTextInput, { onChange: () => {}, placeholder: 'Ask anything', ...props }))
  expect(draw({ value: 'Draft', pending: ' and more' })).toContain('data-pending=" and more"')
  // As text; screen readers have it as the name of the box
  expect(draw({ value: '' })).toContain('>Ask anything<')
  expect(draw({ value: '', pending: 'and more' })).not.toContain('>Ask anything<')
  expect(draw({ value: '' })).not.toContain('data-pending')
})

describe('isEscapeDuringComposition', () => {
  it('returns true for Escape when local composition ref is active', () => {
    expect(isEscapeDuringComposition({ key: 'Escape' }, true)).toBe(true)
  })

  it('returns true for Escape when nativeEvent.isComposing is true', () => {
    expect(
      isEscapeDuringComposition(
        { key: 'Escape', nativeEvent: { isComposing: true } },
        false
      )
    ).toBe(true)
  })

  it('returns true for Escape when event.isComposing is true', () => {
    expect(isEscapeDuringComposition({ key: 'Escape', isComposing: true }, false)).toBe(true)
  })

  it('returns false for Escape when no composition signal is active', () => {
    expect(isEscapeDuringComposition({ key: 'Escape' }, false)).toBe(false)
  })

  it('returns false for non-Escape keys even if composing', () => {
    expect(isEscapeDuringComposition({ key: 'Enter', isComposing: true }, true)).toBe(false)
  })
})

// WEB-10: the mention badges are HTML put into the box with innerHTML. Every value in them is escaped,
// so an icon URL or a path from a config cannot add an attribute (such as onerror) or an element.
describe('mention badge HTML', () => {
  /** The attribute names and decoded values of each tag named `tag`. */
  const tagsOf = (html: string, tag: string) =>
    [...html.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, 'g'))].map(match =>
      [...match[1]!.matchAll(/([^\s=]+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')]),
    )
  const HOSTILE_URL = 'https://icons.example/a.png" onerror="window.__xss=1" x="'

  it('an icon URL with quotes stays one src value (it added an onerror attribute before)', () => {
    sourceIconCache.set('ws-1:linear', HOSTILE_URL)
    const html = renderBadgeHTML('source', 'Linear', undefined, { config: { slug: 'linear', name: 'Linear' } } as never, 'ws-1')
    const images = tagsOf(html, 'img')
    expect(images).toHaveLength(1)
    expect(images[0]!.map(([name]) => name)).toEqual(['src', 'class', 'alt'])
    expect(images[0]![0]![1]).toBe(HOSTILE_URL)
    expect(html).not.toContain('onerror="')
  })

  it('a label and a tooltip with markup or quotes stay text', () => {
    const html = renderBadgeHTML('file', '<img src=x onerror=alert(1)>&amp;', undefined, undefined, undefined, '/tmp/a" onmouseover="alert(1)')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&amp;amp;')
    const span = tagsOf(html, 'span')[0]!
    expect(span.find(([name]) => name === 'title')?.[1]).toBe('/tmp/a" onmouseover="alert(1)')
    expect(span.some(([name]) => name === 'onmouseover')).toBe(false)
  })

  it('the text around mentions is escaped and its line breaks become <br>', () => {
    expect(textToHTML('a <b>"x"</b> & c\nd', [], [])).toBe('a &lt;b&gt;"x"&lt;/b&gt; &amp; c<br>d')
  })
})
