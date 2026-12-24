/** EDT-5: the code block of a pasted `<pre>` (`../pasted-code.ts`), on a few fields of an element (no DOM in unit tests). */
import { describe, expect, test } from 'bun:test'
import { codeOfPre, languageOfPre, type PreElement } from '../pasted-code.ts'

interface Built extends PreElement {
  parentNode: Built | null
}

const text = (value: string): Built => ({ nodeType: 3, nodeName: '#text', nodeValue: value, childNodes: [], parentNode: null })

function el(name: string, classes: string, ...children: Built[]): Built {
  const built: Built = { nodeType: 1, nodeName: name, nodeValue: null, childNodes: children, parentNode: null, getAttribute: attribute => (attribute === 'class' && classes ? classes : null) }
  for (const child of children) child.parentNode = built
  return built
}

describe('the code', () => {
  test('its lines and indentation as they are, without the highlighting and the last line end', () => {
    expect(codeOfPre(el('PRE', '', el('CODE', '', el('SPAN', 'k', text('docker')), text(' compose up -d\n  curl http://localhost\n\necho done\n'))))).toBe('docker compose up -d\n  curl http://localhost\n\necho done')
  })

  test('a line break or an element for each line ends a line, empty ones too', () => {
    expect(codeOfPre(el('PRE', '', text('a'), el('BR', ''), text('b')))).toBe('a\nb')
    expect(codeOfPre(el('PRE', '', el('DIV', '', text('a')), el('DIV', ''), el('DIV', '', el('SPAN', '', text('  b')))))).toBe('a\n\n  b')
    expect(codeOfPre(el('PRE', '', el('DIV', '', text('a\n')), el('DIV', '', text('b\n'))))).toBe('a\nb')
  })
})

test("the language: the code's class, the block's, or that of the box around it; none when none is named", () => {
  const of = (box: string, pre: string, code: string) => {
    const block = el('PRE', pre, el('CODE', code, text('x')))
    el('DIV', box, block)
    return languageOfPre(block)
  }
  expect(of('', '', 'language-java')).toBe('java')
  expect(of('', 'lang-YAML', '')).toBe('yaml')
  expect(of('highlight highlight-source-shell', 'notranslate', '')).toBe('sh')
  expect(of('highlight highlight-source-json', '', '')).toBe('json')
  expect(of('', '', 'hljs java')).toBe('java')
  expect(of('', '', 'hljs language-kotlin')).toBe('kotlin')
  expect(of('', 'wide', 'plain')).toBe('')
  expect(of('', '', 'language-plaintext')).toBe('')
  const wiki = el('PRE', 'syntaxhighlighter-pre', text('x'))
  expect(languageOfPre({ ...wiki, getAttribute: name => (name === 'data-syntaxhighlighter-params' ? 'brush: java; gutter: false; theme: Confluence' : null) })).toBe('java')
})
