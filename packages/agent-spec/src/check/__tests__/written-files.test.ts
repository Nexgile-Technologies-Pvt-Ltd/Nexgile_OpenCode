/** Files that an agent writes: what the check says about its templates. Those of steps are in `codes.test.ts`, with the examples. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readTemplate, writeText } from '../../file-templates/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { EXAMPLE_APPS } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { bytes, good, short, text } from './helpers.ts'

const AGENT = 'agents/helper.yaml'
const FILLS = '    - { template: everything.docx, name: "Order ${input.orderId} in ${run.caseId}", with: { orderId: "${input.orderId}", lines: [a, b] }, as: pdf }\n'

/** A file of Word with this text, places and all. */
function word(markdown: string): Uint8Array {
  const written = writeText('docx', markdown, { timeZone: 'UTC' })
  if (!written.ok) throw new Error(written.message)
  return written.bytes
}
/** The package that uses every field, with another template for its agent. */
function found(fills: string, template?: Uint8Array, more: (agent: string) => string = (agent) => agent) {
  const files = new Map(good('everything')) as Map<string, Uint8Array>
  files.set(AGENT, bytes(more(text(files.get(AGENT)).replace(FILLS, fills))))
  if (template) files.set('templates/letter.docx', template)
  return checkPackage(files as PackageFiles, { cedar, apps: EXAMPLE_APPS }).findings.filter(({ file }) => file === AGENT || file.startsWith('templates/'))
}
const letter = (rest: string) => `    - { template: letter.docx, name: Letter, ${rest} }\n${FILLS}`
const AT = `${AGENT} write_files.templates[0]`

test('the words of the letter really are places', () => {
  expect(readTemplate('docx', word('# {{order}}\n\n{{free letter}}\n')).places.map(({ is }) => is)).toEqual(['value', 'free'])
})

describe('a template that an agent fills', () => {
  test('is used, and what it writes freely needs no value', () => {
    expect(found(letter('with: { order: "${input.orderId}" }'), word('# {{order}}\n\n{{free letter}}\n'))).toEqual([])
    // the input can have the text as well
    expect(found(letter('with: { order: "${input.orderId}", letter: "${input.orderId}" }'), word('# {{order}}\n\n{{free letter}}\n'))).toEqual([])
    expect(found(FILLS, word('# {{order}}\n')).map(short)).toEqual(['TEMPLATE_UNUSED templates/letter.docx'])
  })

  test('needs a value for each other place, and says where it is given', () => {
    const [place, ...rest] = found(letter('with: { ordre: "${input.orderId}" }'), word('# {{order}}\n\n{{free letter}}\n'))
    expect(short(place!)).toBe(`PLACE_NOT_FILLED ${AT}.template`)
    expect(place!.message).toContain('{{order}}: the data have no "order". Do you mean "ordre"? There are "ordre", "letter".')
    expect(place!.fix).toContain('"with" of the agent "helper"')
    expect(rest.map(short)).toEqual([`VALUE_NOT_PLACED ${AT}.with.ordre`])
    // a text of a group cannot be asked for by one name
    expect(found(letter('as: docx'), word('{{free letter.words}}\n')).map(short)).toEqual([`PLACE_NOT_FILLED ${AT}.template`])
  })

  test('a value of the input that can be missing', () => {
    expect(found(letter('with: { photo: "${input.photo}" }'), word('# {{photo}}\n')).map(short)).toEqual([`PLACE_MAY_BE_EMPTY ${AT}.template`])
    expect(found(letter('with: { photo: "${input.photo}" }'), word('{{#photo}}With {{photo}}{{/photo}}\n'))).toEqual([])
  })

  test('a value that is not in the input, a file that is not there, and a name that would change', () => {
    expect(found(letter('with: { order: "${input.number}" }'), word('# {{order}}\n')).map(short)).toEqual([`unknown_field ${AT}.with.order`])
    expect(found(letter('as: pdf')).map(short)).toEqual([expect.stringMatching(/^[A-Z_]+ agents\/helper\.yaml write_files\.templates\[0\]\.template$/)])
    const [name] = found(letter('as: pdf').replace('name: Letter', 'name: Letter.docx'), word('{{free letter}}\n'))
    expect(short(name!)).toBe(`FILE_NAME_CHANGED ${AT}.name`)
    expect(name!.message).toBe('The agent writes a file of the kind "pdf", and its name ends with ".docx". It would be called "Letter.docx.pdf".')
  })

  test('knows the day of the run, which no server of a prompt hears', () => {
    expect(found(letter('with: { day: "${run.startedAt}", order: "${run.id}" }').replace('name: Letter', 'name: "Letter ${run.id}"'), word('# {{day}} {{order}}\n'))).toEqual([])
    expect(found(letter('with: { day: "${steps.read.output.day}" }'), word('# {{day}}\n')).map(short)).toEqual([expect.stringContaining(`${AT}.with.day`)])
  })

  test('in a conversation, nobody gives an input', () => {
    const talks = (agent: string) => `${agent}chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 30d, max_turns: 50, budget: { money: { amount: "5.00", currency: USD } } }\n`
    // the other files of the example have names out of its input
    const alone = (agent: string) => talks(agent.replace(/ {4}- \{ template: everything\.html[\s\S]*?(?= {2}language: de\n)/, ''))
    const chats = (fills: string) => found(fills, word('# {{order}}\n\n{{free letter}}\n'), alone).filter(({ path }) => path[0] === 'write_files').map(short)
    expect(chats(letter('with: { order: A-1 }').replace(FILLS, ''))).toEqual([])
    expect(chats(letter('with: { order: "${input.orderId}" }').replace(FILLS, ''))).toEqual([`CHAT_WITHOUT_INPUT ${AT}.with.order`])
    expect(chats(FILLS)).toEqual([`CHAT_WITHOUT_INPUT ${AT}.name`])
    const [, page, lines, order] = found(FILLS, undefined, talks).filter(({ path }) => path[0] === 'write_files')
    expect([page, lines, order].map((one) => short(one!))).toEqual([1, 2, 3].map((at) => `CHAT_WITHOUT_INPUT ${AGENT} write_files.${['templates[1]', 'data[0]', 'data[1]'][at - 1]}.name`))
    expect(order!.message).toBe('People can talk with the agent "helper", and the name for the file "order" comes from its input. Nobody gives an input in a conversation, so the file could not be written.')
  })
})

describe('the field itself', () => {
  const wrong = (field: string) => found(FILLS, undefined, (agent) => agent.replace(/write_files:\n[\s\S]*?language: de\n/, `write_files: ${field}\n`)).map(({ path, message }) => [path.join('.'), message])
  test('says what is written, each template once, and a kind that comes from it', () => {
    expect(wrong('{ kinds: [docx] }')).toEqual([])
    expect(wrong('{ language: de }')).toEqual([['write_files', expect.stringContaining('Say what the agent writes: "kinds"')]])
    expect(wrong('{ kinds: [docx, docx] }')).toEqual([['write_files.kinds.1', expect.any(String)]])
    expect(wrong('{ kinds: [doc] }')).toEqual([['write_files.kinds.0', expect.any(String)]])
    expect(wrong('{ templates: [{ template: everything.docx, name: A, with: { orderId: a, lines: [] } }, { template: everything.docx, name: B }] }')).toEqual([['write_files.templates.1.template', '"everything.docx" stands here twice.']])
    expect(wrong('{ templates: [{ template: everything.docx, name: A, as: xlsx }] }')).toEqual([['write_files.templates.0.as', 'From the template "everything.docx" comes a file of the kind "docx" or "pdf", and not "xlsx".']])
  })
})

describe('pages of HTML, blocks, JSON and XML', () => {
  const PUBLISH = 'workflows/publish-product.yaml'
  const TURNOVER = 'workflows/turnover.yaml'
  const BOOKKEEPER = 'agents/bookkeeper.yaml'
  /** What the check says about the example after these changes: `[file, what is there, what stands in its place]`. */
  function says(...changes: ReadonlyArray<readonly [file: string, was: string, is: string]>) {
    const files = new Map(good('product-pages')) as Map<string, Uint8Array>
    for (const [file, was, is] of changes) {
      const before = text(files.get(file))
      if (!before.includes(was)) throw new Error(`${file} has no "${was}"`)
      files.set(file, bytes(before.replace(was, () => is)))
    }
    return checkPackage(files as PackageFiles, { cedar, apps: EXAMPLE_APPS }).findings
  }
  const PAGE = 'templates/product.html'
  const SCRIPT = ['</main>', '</main>\n<script>show()</script>\n<img src="https://pictures.example.com/a.png" alt="A">'] as const

  test('what a page loses is said once, with its line and with the way to keep it', () => {
    const lost = says([PAGE, ...SCRIPT])
    expect(lost.map(({ code, message }) => `${code} ${message}`)).toEqual(['TAKEN_OUT_OF_PAGE In line 46: a script will not be in the file: <script>', 'TAKEN_OUT_OF_PAGE In line 47: a picture from outside will not be in the file: https://pictures.example.com/a.png'])
    expect(lost[0]!.fix).toContain('html: { scripts: true }')
    expect(lost[1]!.fix).toContain('html: { pictures_from: [pictures.example.com] }')
    const rules = (html: string): [string, string, string] => [PUBLISH, '        template: product.html\n', `        template: product.html\n        html: ${html}\n`]
    expect(says([PAGE, ...SCRIPT], rules('{ scripts: true, pictures_from: [pictures.example.com] }'))).toEqual([])
    expect(says([PAGE, ...SCRIPT], rules('{ pictures_from: [pictures.example.com] }')).map(({ message }) => message)).toEqual(['In line 46: a script will not be in the file: <script>'])
    // a value never becomes a part of a script
    expect(says([PAGE, SCRIPT[0], '</main>\n<script>show("{{sku}}")</script>'], rules('{ scripts: true }')).map(short)).toEqual([`TEMPLATE_BROKEN ${PAGE} `.trim()])
  })

  test('a picture is a file of the case, unless the package names a server', () => {
    const [wrong, ...rest] = says([PUBLISH, '          front: ${input.front}\n', '          front: ${input.name}\n'])
    expect([short(wrong!), rest]).toEqual([`PLACE_NOT_FILLED ${PUBLISH} steps[2].steps[1].template`, []])
    expect(wrong!.message).toContain('{{front}} is a picture, and this is a text. Give it a file of the case')
    expect(says([PUBLISH, '          front: ${input.front}\n', '          front: ${input.name}\n'], [PUBLISH, '        template: product.html\n', '        template: product.html\n        html: { pictures_from: [pictures.example.com] }\n'])).toEqual([])
  })

  test('a block that has a mistake is named', () => {
    const at = (...change: readonly [string, string]) => says([TURNOVER, ...change]).map(short)
    expect(at('value: "{{month}}"', 'value: "{{mont}}"')).toEqual([`PLACE_NOT_FILLED ${TURNOVER} steps[2].blocks[2]`])
    expect(at('{ field: sales, heading: Sales }', '{ field: sale, heading: Sales }')).toEqual([`PLACE_NOT_FILLED ${TURNOVER} steps[2].blocks[4]`])
    expect(at('table: days', 'table: day')).toEqual([`PLACE_NOT_FILLED ${TURNOVER} steps[2].blocks[4]`, `VALUE_NOT_PLACED ${TURNOVER} steps[2].with.days`])
    expect(at('picture: chart', 'picture: month')[0]).toBe(`PLACE_NOT_FILLED ${TURNOVER} steps[2].blocks[5]`)
    expect(at('{{/open}}', '')[0]).toBe(`TEMPLATE_BROKEN ${TURNOVER} steps[2].blocks[1]`)
    expect(at('Turnover of {{month}}" }\n', 'Turnover of ${input.month}" }\n')[0]).toBe(`PLACE_NOT_FILLED ${TURNOVER} steps[2].blocks[0]`)
  })

  test('a value has to fit its shape, as far as anybody knows before a run', () => {
    const at = (...change: readonly [string, string]) => says([PUBLISH, ...change]).map((one) => `${short(one)}: ${one.message}`)
    expect(at('      sizes: ${input.sizes}\n    shape:', '      sizes: ${input.name}\n    shape:')).toEqual([expect.stringMatching(/^wrong_type .* steps\[3\]\.value\.sizes: This has to be a list, and it is a text\./)])
    expect(at('      text: ${steps.text.output.story}\n', '')).toEqual([expect.stringContaining('steps[3].value: The field "text" is needed here.')])
    expect(at('amount: "${steps.until-it-is-right.output.price}"', 'amount: "${input.before}"')).toEqual([expect.stringContaining('may be missing, and "amount" is needed here')])
    // a field that the shape does not name is left out of a whole result, and is a mistake where somebody has written it
    expect(at('              pieces: { type: integer }\n            required: [size, pieces]', '            required: [size]')).toEqual([])
    expect(at('price: { amount:', 'title: ${input.name}\n      price: { amount:')).toEqual([expect.stringContaining('unknown_field')])
  })

  test('a place in XML, and what an agent gives to its file of JSON', () => {
    expect(says(['templates/feed.xml', '{{name}}', '{{nam}}']).map(short)).toEqual([`PLACE_NOT_FILLED ${PUBLISH} steps[5].template`, `VALUE_NOT_PLACED ${PUBLISH} steps[5].with.name`])
    expect(says(['templates/feed.xml', '</Name>', '']).map(short)[0]).toBe('TEMPLATE_BROKEN templates/feed.xml')
    expect(says([BOOKKEEPER, 'currency: EUR }', 'currency: "${input.sales}" }']).map(short)).toEqual([])
    expect(says([BOOKKEEPER, 'currency: EUR }', 'currency: CHF }']).map(short)).toEqual([`wrong_value ${BOOKKEEPER} write_files.data[0].with.currency`])
    expect(says([BOOKKEEPER, 'currency: EUR }', 'curency: EUR }']).map(short)).toEqual([expect.stringContaining('write_files.data[0].with.curency')])
    expect(says([BOOKKEEPER, 'name: turnover-${input.month}', 'name: turnover.xml']).map(({ code, fix }) => [code, fix])).toEqual([['FILE_NAME_CHANGED', `Take the ending out of the name in line 16 of ${BOOKKEEPER}.`]])
    expect(says([BOOKKEEPER, 'name: turnover-${input.month}', 'name: turnover.jsonl']).map(({ fix }) => fix)).toEqual([expect.stringContaining('"as: jsonl"')])
  })
})
