/** `<serial>` in an answer is what the agent wrote, not HTML: it used to disappear ("shows Welcome below it"). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'

/** What a person reads. */
const read = (markdown: string) => renderToStaticMarkup(<Markdown mode="full">{markdown}</Markdown>)
  .replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim()

describe('angle brackets that are no HTML', () => {
  test.each([
    'It shows "Welcome <serial>" below the form.',
    'Call GET /api/2/things/<thingId>/features/<featureId> with a token.',
    'retrieveThing returns a CompletionStage<Response>, not an Optional<Thing>.',
    'A Page<Link> holds each Optional<S>.',
    '- one line of <device-id>\n- another',
  ])('stay: %s', markdown => {
    expect(read(markdown).replace(/\s+/g, ' ')).toBe(markdown.replace(/\n?- /g, ' ').trim().replace(/\s+/g, ' '))
  })

  test('stay on a line of their own, with what the lines after it say', () => {
    expect(read('<serial>\nis the number on the back.')).toBe('<serial>\nis the number on the back.')
    expect(read('Send:\n\n<deviceId>\n\nand wait.')).toContain('<deviceId>')
  })

  test('HTML is still HTML', () => {
    const html = (markdown: string) => renderToStaticMarkup(<Markdown mode="full">{markdown}</Markdown>)
    expect(html('Press <kbd>Esc</kbd>, H<sub>2</sub>O<br>next')).toMatch(/<kbd[^>]*>Esc<\/kbd>.*<sub>2<\/sub>O<br\/?>/)
    expect(html('<details><summary>More</summary>\n\ntext\n\n</details>')).toContain('<summary')
    expect(html('a <script>alert(1)</script> b')).not.toContain('script')
    expect(html('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg> after')).not.toContain('path')
  })

  test('a tag that is text runs nothing', () => {
    expect(renderToStaticMarkup(<Markdown mode="full">{'x <foo onclick="alert(1)"> y'}</Markdown>)).not.toMatch(/<foo/)
  })
})
