/** A step that puts a document into a knowledge base, takes one out or looks for one (KNW-10): what its file may say, and what is found before anybody runs it. */
import { describe, expect, test } from 'bun:test'
import { problemsOf } from '../../schema/__tests__/helpers.ts'
import { changesBase, PACKAGE_LIMITS, pathText, TestBaseDocumentsSchema, waitsForBase, WorkflowSchema, type KeepStep } from '../../schema/index.ts'
import { swap, write } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const [CLOSE, TIDY] = ['workflows/close-ticket.yaml', 'workflows/tidy-up.yaml']
const keep = (more: object) => ({ id: 'keep', title: 'Keep it', kind: 'keep-in-knowledge', connection: 'solutions', key: 'a', ...more })
const says = (more: object) => problemsOf(WorkflowSchema, { id: 'w', title: 'W', time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [], input: { type: 'object', properties: {} }, steps: [keep(more)] })
  .filter(({ path }) => path[0] === 'steps').map(({ path, message }) => `${pathText(path.slice(2))}: ${message}`)

describe('the file', () => {
  test('a step does exactly one thing with the base', () => {
    for (const way of [{ text: 'So.' }, { file: '${input.a}' }, { look: true }, { take_out: true }]) expect(says(way)).toEqual([])
    expect(says({})).toEqual([': A "keep-in-knowledge" has exactly one of "file", "text", "look" and "take_out". None is there.'])
    expect(says({ text: 'So.', look: true })).toEqual([': A "keep-in-knowledge" has exactly one of "file", "text", "look" and "take_out". Here are "text" and "look".'])
    expect(says({ look: false, text: 'So.' })[0]).toContain('Write "look: true", or leave it out.')
  })

  test('what belongs to a document needs one, and who goes on at once or only looks waits for nothing', () => {
    const all = { name: 'A', fields: { country: ['DE', 'AT'], number: 7, isNew: true, day: '${input.day}' }, readers: ['role:legal'], hide: ['name', 'email'] }
    expect(says({ text: 'So.', ...all, then: 'wait', deadline: '3d' })).toEqual([])
    expect(says({ take_out: true, ...all }).map((line) => line.split(':')[0])).toEqual(['name', 'fields', 'readers', 'hide'])
    expect(says({ look: true, then: 'wait', deadline: '3d' }).map((line) => line.split(':')[0])).toEqual(['then', 'deadline'])
    expect(says({ text: 'So.', then: 'go_on', deadline: '3d' })).toEqual(['deadline: A step that goes on at once waits for nothing. Take "deadline" out, or write "then: wait".'])
    expect(says({ take_out: true, then: 'go_on' })).toEqual([])
  })

  test('its lists hold what a document can have', () => {
    expect(says({ text: 'So.', readers: ['role:legal', 'role:legal'] })).toHaveLength(1)
    expect(says({ text: 'So.', hide: ['names'] })).toHaveLength(1)
    expect(says({ text: 'So.', hide: [] })).toHaveLength(1)
    const values = (count: number) => ({ text: 'So.', fields: { of: Array.from({ length: count }, (_, at) => `v${at}`) } })
    expect([says(values(50)).length, says(values(51)).length]).toEqual([0, 1])
    const fields = (count: number) => ({ text: 'So.', fields: Object.fromEntries(Array.from({ length: count }, (_, at) => [`f${at}`, 'x'])) })
    expect([says(fields(30)).length, says(fields(31)).length, says({ text: 'So.', fields: {} }).length]).toEqual([0, 1, 1])
  })

  test('who only looks changes nothing, and who goes on at once does not wait', () => {
    const is = (step: Pick<KeepStep, 'look' | 'then'>) => [changesBase(step), waitsForBase(step)]
    expect([is({}), is({ then: 'wait' }), is({ then: 'go_on' }), is({ look: true })]).toEqual([[true, true], [true, true], [true, false], [false, false]])
    expect(PACKAGE_LIMITS.keptDocuments).toBe(200)
  })

  test('a document of a test has the key under which the step finds it, and no two have the same', () => {
    const documents = (...keys: Array<string | undefined>) => problemsOf(TestBaseDocumentsSchema, keys.map((key, at) => ({ title: `Of ${at}`, text: 'So.', ...(key !== undefined && { key }) }))).map(({ path, message }) => `${pathText(path)}: ${message}`)
    expect(documents('ticket-1', undefined, 'ticket-2', undefined)).toEqual([])
    expect(documents('ticket-1', undefined, 'ticket-1')).toEqual(['[2].key: Two documents have the key "ticket-1", and the second one would replace the first.'])
    expect(documents('two\nlines')).toHaveLength(1)
  })
})

describe('the check', () => {
  test('the base is a connection of its own kind', () => {
    expect(codes('closed-tickets')).toEqual([])
    expect(codes('closed-tickets', swap(TIDY, 'connection: solutions', 'connection: solution'))).toEqual([`UNKNOWN_NAME ${TIDY} steps[0].connection`])
  })

  test('each entry of a list, and each round of a loop, has a key of its own', () => {
    const key = (words: string) => codes('closed-tickets', swap(TIDY, 'ticket-${item}', words))
    for (const words of ['${item}', '${index}', 'ticket-${item}-of-${run.id}']) expect([words, key(words)]).toEqual([words, []])
    for (const words of ['all', '${run.id}', '${input.items}']) expect([words, key(words).some((code) => code === `DOCUMENTS_UNDER_ONE_KEY ${TIDY} steps[0].key`)]).toEqual([words, true])
    const loop = (step: string) => found('closed-tickets', write(TIDY, `id: tidy-up
title: Take old solutions out
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { tickets: { type: array, maxItems: 9, items: { type: integer } } }, required: [tickets] }
steps:
  - id: all
    title: All
    kind: each
    items: \${input.tickets}
    at_once: 1
    max: 9
    steps:
      - { id: known, title: Known, kind: keep-in-knowledge, connection: solutions, key: "ticket-\${item}", look: true }
      - { id: gone, title: Gone, kind: keep-in-knowledge, connection: solutions, ${step} }
  - { id: done, title: Done, kind: end, result: done }
deadline: 1h
`)).filter(({ code }) => code === 'DOCUMENTS_UNDER_ONE_KEY')
    expect(loop('key: "ticket-${item}", take_out: true')).toEqual([])
    expect(loop('key: "${steps.known.output.key}", take_out: true')).toEqual([])
    expect(loop('key: all, look: true')).toEqual([])
    expect(loop('key: all, take_out: true').map(({ message }) => message)).toEqual(['The step "gone" is done for each item of "all", and "all" is the same for all of them. Each document would replace the one before it.'])
    // a list inside of the loop has entries of its own
    expect(loop('items: "${input.tickets}", key: "ticket-${item}", take_out: true')).toEqual([])
  })

  test('a field has something that a search can compare', () => {
    const field = (words: string) => found('closed-tickets', swap(CLOSE, 'fields: { product: "${input.product}" }', `fields: { product: ${words} }`)).filter(({ code }) => code === 'DOCUMENT_FIELD_NOT_PLAIN').map(({ message }) => message)
    for (const words of ['"${input.product}"', '"${input.number}"', '["${input.product}", other]', '"${steps.known.output.isThere}"', '"${steps.known.output}"']) expect([words, field(words).length]).toEqual([words, words.endsWith('output}"') ? 1 : 0])
    expect(field('{ name: "${input.product}" }')).toEqual(['The field "product" of the document is a value that has fields of its own. A search compares only texts, numbers, days, and true or false.'])
  })

  test('when nobody says yes in time, there is time left for what comes then', () => {
    const late = (deadline: string) => found('closed-tickets', swap(CLOSE, 'deadline: 5d', `deadline: ${deadline}`)).filter(({ code }) => code === 'NO_TIME_LEFT').map(({ path, message }) => [pathText(path), message])
    expect(late('9d')).toEqual([])
    expect(late('10d')).toEqual([['steps[1].deadline', expect.stringContaining('The step "keep" waits 10d until its document can be found')]])
  })
})
