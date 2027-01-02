/** Text that runs from right to left in an answer: each block by most of its letters, code always from the left, and nothing at all for everybody else. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'
import { directionOf } from '../rehypeDirection'

const html = (text: string, mode: 'minimal' | 'full' | 'terminal' = 'minimal') => renderToStaticMarkup(<Markdown mode={mode}>{text}</Markdown>)

describe('the direction of a text', () => {
  test.each([
    ['السعر خاطئ في الصفحة.', 'rtl'],
    ['React Router يوفر المسارات التي تحتاجها الصفحة.', 'rtl'],
    ['המחיר שגוי בדף.', 'rtl'],
    ['The word مرحبا stands on the page of the shop.', 'ltr'],
    ['Der Preis ist falsch.', 'ltr'],
    ['値段が間違っています。', 'ltr'],
    ['22.50 €', undefined],
    ['', undefined],
  ] as const)('%p runs %p', (text, direction) => { expect(directionOf(text)).toBe(direction) })
})

describe('the blocks of an answer', () => {
  test('German, Japanese and English have no direction of their own', () => {
    expect(html('# Der Preis\n\n値段を直しました。\n\n- one\n- two\n\n> said\n\n| a | b |\n|---|---|\n| 1 | 2 |')).not.toContain('dir=')
  })

  test.each(['minimal', 'full', 'terminal'] as const)('paragraphs, headings, lists and tables in Arabic run from the right (%p)', (mode) => {
    const out = html('## السعر\n\nأصلحت السعر في `site/index.html`.\n\n1. الأول\n2. الثاني\n\n- بند\n\n| المنتج | السعر |\n|---|---|\n| كوب | 12 |', mode)
    for (const tag of [...(mode === 'terminal' ? [] : ['h2']), 'p', 'ol', 'ul', 'table']) expect(out, tag).toMatch(new RegExp(`<${tag} dir="rtl"`))
    // what stands inside has it from there
    expect(out).not.toMatch(/<(?:li|td|th) dir=/)
  })

  test('a block in another language says so, inside one from the right and beside it', () => {
    const out = html('> قال لي:\n>\n> The price is wrong, and nobody knows since when.\n>\n> هذا ما كتبه العميل اليوم في الرسالة، وأظن أنه على حق في هذا الأمر كله.\n\nIt is right now.')
    expect(out).toContain('<blockquote dir="rtl"')
    expect(out).toMatch(/<p dir="ltr"[^>]*>The price is wrong/)
    expect(out).toMatch(/<p class="[^"]*">It is right now/)
  })

  test('the letters of code do not count, and code keeps its own direction', () => {
    const out = html('شغّل `node --test test/every-single-file-of-the-shop.test.js --reporter=spec` الآن.')
    expect(out).toContain('<p dir="rtl"')
    expect(out).toMatch(/<code class="[^"]*\[direction:ltr\][^"]*"/)
  })
})
