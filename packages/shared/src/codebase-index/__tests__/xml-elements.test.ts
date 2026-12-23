import { describe, expect, it } from 'bun:test'
import { childOf, childrenOf, readXml, textOf, type XmlElement } from '../xml-elements.ts'

/** The tree as text: `a(b,c)`. */
const shape = (e: XmlElement | null): string => (e ? `${e.name}${e.children.length ? `(${e.children.map(shape).join(',')})` : ''}` : '')

describe('readXml', () => {
  it('reads the elements with their lines, their texts and what is inside each other', () => {
    const root = readXml('<?xml version="1.0"?>\n<!-- <no/> -->\n<Flow xmlns="x">\n  <rule>\n    <name>Large &amp; urgent</name>\n    <empty/>\n  </rule>\n  <rule><name> second\n </name></rule>\n</Flow>\n')!
    expect(shape(root)).toBe('Flow(rule(name,empty),rule(name))')
    expect([root.line, ...childrenOf(root, 'rule').map(r => r.line)]).toEqual([3, 4, 8])
    expect(textOf(root, 'rule', 'name')).toBe('Large & urgent')
    expect(textOf(root.children[1], 'name')).toBe('second')
    expect(textOf(root, 'rule', 'none')).toBe('')
    expect(childOf(root, 'none', 'name')).toBeUndefined()
    // an element with others inside has no text of its own
    expect(root.text).toBe('')
  })

  it('takes prefixes off, and reads entities, CDATA and comments inside a text', () => {
    const root = readXml('<asx:abap><a:t>&lt;b&gt; &#65;&#x42; &unknown; &#0;</a:t><c><![CDATA[1 < 2 && </c>]]> <!-- note --> end</c></asx:abap>')!
    expect(shape(root)).toBe('abap(t,c)')
    expect(textOf(root, 't')).toBe('<b> AB &unknown; &#0;')
    expect(textOf(root, 'c')).toBe('1 < 2 && </c>  end')
  })

  it('reads tags that go over several lines, as Prettier writes them', () => {
    const root = readXml('<Rule\n  xmlns="x"\n>\n  <fullName\n    >Amount</fullName\n  >\n  <active>true</active>\n</Rule\n>')!
    expect([textOf(root, 'fullName'), textOf(root, 'active'), childOf(root, 'active')!.line]).toEqual(['Amount', 'true', 7])
  })

  it('never fails on what is no good XML', () => {
    expect(readXml('')).toBeNull()
    expect(readXml('no tags at all, 1 < 2')).toBeNull()
    expect(shape(readXml('<a><b>one<c>two</a>'))).toBe('a(b(c))')
    expect(shape(readXml('</x><a></y><b>1</b>'))).toBe('a(b)')
    expect(shape(readXml('<a><b'))).toBe('a')
    expect(shape(readXml('<a/>\n<b/>'))).toBe('a')
    expect(readXml('<a><![CDATA[never closed')).toMatchObject({ name: 'a' })
    // deeper than anyone writes
    const deep = readXml('<x>'.repeat(5_000))
    expect(deep?.name).toBe('x')
  })

  it('takes 4 MB in less than two seconds', () => {
    const one = '  <objectPermissions>\n    <allowCreate>true</allowCreate>\n    <object>Order__c</object>\n  </objectPermissions>\n'
    const text = `<Profile>\n${one.repeat(Math.ceil((4 * 1024 * 1024) / one.length))}</Profile>`
    const at = performance.now()
    const root = readXml(text)!
    expect(performance.now() - at).toBeLessThan(2_000)
    expect(root.children.length).toBeGreaterThan(30_000)
    expect(root.children.at(-1)!.line).toBe(text.split('\n').length - 4)
  })
})
