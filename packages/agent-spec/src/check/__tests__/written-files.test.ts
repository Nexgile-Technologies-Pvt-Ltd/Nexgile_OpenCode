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
    const chats = (fills: string) => found(fills, word('# {{order}}\n\n{{free letter}}\n'), talks).filter(({ path }) => path[0] === 'write_files').map(short)
    expect(chats(letter('with: { order: A-1 }').replace(FILLS, ''))).toEqual([])
    expect(chats(letter('with: { order: "${input.orderId}" }').replace(FILLS, ''))).toEqual([`CHAT_WITHOUT_INPUT ${AT}.with.order`])
    expect(chats(FILLS)).toEqual([`CHAT_WITHOUT_INPUT ${AT}.name`])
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
