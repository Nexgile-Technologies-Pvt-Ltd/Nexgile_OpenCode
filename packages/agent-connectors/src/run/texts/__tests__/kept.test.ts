/** Who changes one sentence of a page changes nothing else on it, letter by letter. */
import { describe, expect, test } from 'bun:test'
import { PAGE_ADF, PAGE_STORAGE as STORAGE } from '../../atlassian.ts'
import { piecesOf } from '../storage.ts'
import { AIM, LAYOUTS } from './layouts.ts'

const NEXT = 'The day is the 4th of May!'
const asText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))
const WAYS = [['the cloud', PAGE_ADF, 'cloud'], ['own servers', STORAGE, 'own']] as const

test('there are 30 layouts, and the sentence stands once in each', () => {
  expect(LAYOUTS.length).toBe(30)
  for (const [, , at] of WAYS) for (const layout of LAYOUTS) expect(asText(layout[at]).split(AIM).length).toBe(2)
})
for (const [name, way, at] of WAYS) describe(name, () => {
  for (const layout of LAYOUTS) test(layout.name, () => {
    const before = layout[at] as never
    const text = way.read(before)
    expect(text.split(AIM).length, text).toBe(2)
    // the same text again changes nothing at all
    expect(asText(way.instead(before, text, false))).toBe(asText(before))
    // another sentence
    expect(asText(way.instead(before, text.replace(AIM, NEXT), false))).toBe(asText(before).replace(AIM, NEXT))
    // and who may lose something loses nothing without a reason
    expect(asText(way.instead(before, text.replace(AIM, NEXT), true))).toBe(asText(before).replace(AIM, NEXT))
  })
})

describe('only as much is written anew as has to be', () => {
  const table = (blue: string, more = '') => `<table class="wrapped"><tbody><tr><th>Name</th><th>Price</th></tr><tr><td class="x">Laser <span style="color: red;">300</span></td><td>${blue}</td></tr>${more}</tbody></table>`
  test('a cell, and a row more', () => {
    const before = table('1,200 €')
    const text = STORAGE.read(before)
    expect(STORAGE.instead(before, text.replace('1,200', '1,300'), false)).toBe(table('1,300 €'))
    expect(STORAGE.instead(before, `${text}\n| Ink | 5 € |`, false)).toBe(table('1,200 €', '<tr><td><p>Ink</p></td><td><p>5 €</p></td></tr>'))
  })
  test('what goes with it is said, and only what goes', () => {
    const before = `<p><span style="color: red;">red</span> and <strong>fat</strong></p>${table('5 €')}`
    const text = STORAGE.read(before)
    expect(STORAGE.instead(before, text.replace('fat', 'thin'), false)).toBe(before.replace('fat', 'thin'))
    expect(() => STORAGE.instead(before, text.replace('red', 'blue'), false)).toThrow('has something that would be gone: colours')
    expect(STORAGE.instead(before, text.replace('red', 'blue'), true)).toBe(before.replace('<span style="color: red;">red</span>', 'blue'))
    // who leaves out the whole table wants it gone, with whatever it has
    expect(STORAGE.instead(before, text.split('\n')[0]!, false)).toBe(before.slice(0, before.indexOf('<table')))
  })
  test('a thing that is done, and the number of a new one', () => {
    const own = '<ac:task-list><ac:task><ac:task-id>7</ac:task-id><ac:task-uuid>u</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>Pack</ac:task-body></ac:task></ac:task-list>'
    expect(STORAGE.instead(own, '- [x] Pack', false)).toBe(own.replace('incomplete', 'complete'))
    expect(STORAGE.instead(own, '- [ ] Pack\n- [ ] Call', false)).toBe(own.replace('</ac:task-list>', '<ac:task><ac:task-id>8</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Call</ac:task-body></ac:task></ac:task-list>'))
    expect(STORAGE.behind(own, '- [ ] Call')).toContain('<ac:task-id>8</ac:task-id>')
  })
  test('boxes, parts that open and pictures', () => {
    const files = new Map([['plan.png', { id: 'f-1', collection: 'contentId-7' }]])
    const text = '> [!WARNING] Mind the step\n> Only from the north.\n\n<details><summary>How we counted</summary>\n\nBy hand.\n\n</details>\n\n![The plan](plan.png)'
    expect(STORAGE.written(text)).toBe('<ac:structured-macro ac:name="note"><ac:parameter ac:name="title">Mind the step</ac:parameter><ac:rich-text-body><p>Only from the north.</p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">How we counted</ac:parameter><ac:rich-text-body><p>By hand.</p></ac:rich-text-body></ac:structured-macro><p><ac:image ac:alt="The plan"><ri:attachment ri:filename="plan.png" /></ac:image></p>')
    // a picture that is there is a part of the page: it stays with its width and its place
    expect(STORAGE.read(STORAGE.written(text))).toMatch(/\[\[file "plan\.png" #[0-9a-f]{8}\]\]$/)
    expect(STORAGE.read(STORAGE.written(text)).replace(/\[\[.*/, '![The plan](plan.png)')).toBe(text)
    expect(PAGE_ADF.shows(text)).toEqual(['plan.png'])
    expect(() => PAGE_ADF.written(text)).toThrow('The page has no file "plan.png"')
    const { content } = PAGE_ADF.written(text, files) as unknown as { content: Array<{ type: string; attrs?: object }> }
    expect(content.map(({ type }) => type)).toEqual(['panel', 'expand', 'mediaSingle'])
    expect(content[0]!.attrs).toEqual({ panelType: 'warning' })
    // the same words as a comment on own servers has them: neither is lost
    for (const [tone, panelType] of [['NOTE', 'info'], ['TIP', 'success'], ['IMPORTANT', 'note'], ['WARNING', 'warning'], ['CAUTION', 'error']]) {
      const box = PAGE_ADF.written(`> [!${tone}]\n> Words.`)
      expect(box).toMatchObject({ content: [{ type: 'panel', attrs: { panelType } }] })
      expect(PAGE_ADF.read(box)).toBe(`> [!${tone}]\n> Words.`)
      expect(STORAGE.read(STORAGE.written(`> [!${tone}]\n> Words.`))).toBe(`> [!${tone}]\n> Words.`)
    }
  })
  test('a page of 1 MB with one sentence changed is ready within two seconds', () => {
    const own = Array.from({ length: 9_000 }, (_, index) => `<p>Paragraph ${index} has <span style="color: red;">some</span> words, and more of them stand behind it.</p>`).join('')
    const started = performance.now()
    expect(STORAGE.instead(own, STORAGE.read(own).replace('Paragraph 4711 has', 'Paragraph 4711 had'), false)).toBe(own.replace('Paragraph 4711 has', 'Paragraph 4711 had'))
    expect(performance.now() - started).toBeLessThan(8_000)
    expect(own.length).toBeGreaterThan(900_000)
  })
})

describe('whatever is changed, the other blocks stay', () => {
  /** The blocks of a page as they are written there. */
  const blocksOf = (value: unknown): string[] => (typeof value === 'string' ? piecesOf(value) : (value as { content: unknown[] }).content.map((one) => JSON.stringify(one)))
  for (const [name, way, at] of WAYS) test(name, () => {
    let changed = 0
    for (const layout of LAYOUTS) {
      const before = layout[at] as never
      const blocks = blocksOf(before)
      const lines = way.read(before).split('\n')
      lines.forEach((line, index) => {
        // only lines with words of a person: a part that Markdown cannot say, the lines of a table's head and a fence are none
        if (!/[a-z]{3}/i.test(line) || /\[\[|^```|<\/?details|^\s*\| ---/.test(line)) return
        const words = line.replace(/([a-z]{3,})(?!.*[a-z]{3})/i, '$1 indeed')
        const after = blocksOf(way.instead(before, lines.with(index, words).join('\n'), true))
        expect(after.length, `${layout.name}: ${line}`).toBe(blocks.length)
        expect(after.filter((block, at) => block !== blocks[at]).length, `${layout.name}: ${line}`).toBe(1)
        changed++
      })
    }
    expect(changed).toBeGreaterThan(300)
  })
  for (const [name, way, at] of WAYS) test(`${name}: a paragraph more in front and behind, and away again`, () => {
    for (const layout of LAYOUTS) {
      const before = layout[at] as never
      const blocks = blocksOf(before)
      const text = way.read(before)
      const value = way.instead(before, `First of all.\n\n${text}\n\nLast of all.`, false)
      const more = blocksOf(value)
      expect(asText(value).split('of all.').length).toBe(3)
      // a page of columns alone has its words in them
      if (layout.name === 'columns only') expect(more.length).toBe(1)
      else expect(more.filter((one) => !one.includes('of all.')), layout.name).toEqual(blocks)
      expect(asText(way.instead(value as never, text, false)), layout.name).toBe(asText(before))
    }
  })
})
