/** Which agents ask which tables: what the page "Let an agent ask" writes passes the check of the package, and changes nothing for another agent. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { rightOf } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { askableIn, askedBy, letAsk } from '../asking'

setupI18n()
const { t } = i18n
const DAY = '2027-01-04'
const fixture = (name: string): PackageFiles => {
  const folder = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1', name)
  const all = (inside: string): string[] => readdirSync(inside).flatMap((one) => (statSync(join(inside, one)).isDirectory() ? all(join(inside, one)) : [join(inside, one)]))
  return new Map(all(folder).map((path) => [relative(folder, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
}
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const withFile = (files: PackageFiles, path: string, text: string): PackageFiles => new Map([...files, [path, new TextEncoder().encode(text)]])
const agent = (id: string, title: string, tools = '[]'): string => `id: ${id}
title: ${title}
description: Answers questions about sales.
role: You answer questions of the sales team.
instructions: Answer in one sentence.
model: main
mode: read
output: { type: object, properties: { answer: { type: string } }, required: [answer] }
chat:
  open_to: [role:finance-lead]
  time_zone: Europe/Berlin
  keep: 90d
  max_turns: 20
  budget: { money: { amount: "2.00", currency: EUR } }
budget: { money: { amount: "0.30", currency: EUR } }
max_model_calls: 6
tools: ${tools}
`
const SALES = withFile(withFile(fixture('sales'), 'agents/helper.yaml', agent('helper', 'Sales helper')), 'models.yaml', 'models:\n  main: { description: Answers questions }\n')
const FIGURES = fixture('figures')

function ask(files: PackageFiles, who: string, tables?: readonly string[]) {
  const model = modelOf(files)
  const done = letAsk(t, { files, model }, model.agents[who]!, tables ?? askableIn(model).flatMap((one) => one.tables.map(({ id }) => id)), DAY)
  if (!done.ok) throw new Error(JSON.stringify(done))
  return { files: done.files, model: modelOf(done.files), changed: [...done.files].filter(([path, bytes]) => files.get(path) !== bytes).map(([path]) => path).sort() }
}
const errorsOf = (files: PackageFiles) => checkPackage(files).findings.filter(({ severity, code }) => severity === 'error' && code !== 'READ_NOT_APPROVED').map(({ code, file, message }) => `${code} ${file}: ${message}`)

describe('an agent that asks nothing yet', () => {
  const tables = Object.keys(modelOf(SALES).objects).sort()
  const { files, model, changed } = ask(SALES, 'helper')

  test('gets one read for all tables of the database, and the policy for it', () => {
    expect(askableIn(modelOf(SALES)).map(({ connection, tables: all }) => [connection, all.map(({ id }) => id).sort()])).toEqual([['warehouse', tables]])
    const read = model.reads['ask-tables']!
    expect(read).toMatchObject({ connection: 'warehouse', state: 'draft', valid: { from: DAY, until: null }, source: { kind: 'person', ref: 'Studio' } })
    expect('question' in read.call && [...read.call.question].sort()).toEqual(tables)
    expect(model.agents.helper!.tools).toEqual(['read:ask-tables'])
    expect([...askedBy(model, model.agents.helper!)].sort()).toEqual(tables)
    expect(changed.filter((path) => !path.startsWith('policies/'))).toEqual(['agents/helper.yaml', 'ontology/reads/ask-tables.yaml'])
  })

  test('so may whoever sees a row, because an agent does only what the person behind it may do too', () => {
    expect(rightOf(files, { part: 'agents', id: 'helper' }, 'ask-tables')).toBe('allowed')
    const seeing = new Set(Object.values(model.objects).flatMap(({ questions }) => questions!.rows.map(({ who }) => who.replace('role:', ''))))
    expect(seeing.size).toBeGreaterThan(1)
    for (const id of seeing) expect([id, rightOf(files, { part: 'roles', id }, 'ask-tables')]).toEqual([id, 'allowed'])
    expect(rightOf(files, { part: 'roles', id: 'somebody-else' }, 'ask-tables')).toBe('nobody')
  })

  test('and the package is as right as before', () => expect(errorsOf(files)).toEqual(errorsOf(SALES)))

  test('a second time the same changes no file', () => expect(ask(files, 'helper').changed).toEqual([]))

  test('a policy that somebody took out comes back with the same tables', () => {
    const without = new Map([...files].filter(([path]) => !path.startsWith('policies/')))
    expect(rightOf(without, { part: 'agents', id: 'helper' }, 'ask-tables')).toBe('nobody')
    const again = ask(without, 'helper')
    expect(again.changed.every((path) => path.startsWith('policies/'))).toBe(true)
    expect(rightOf(again.files, { part: 'agents', id: 'helper' }, 'ask-tables')).toBe('allowed')
  })
})

describe('an agent that asks some tables', () => {
  const all = askedBy(modelOf(FIGURES), modelOf(FIGURES).agents.figures!)

  test('asks fewer or more of them through the same read', () => {
    const fewer = ask(FIGURES, 'figures', all.filter((id) => id !== 'complaint'))
    expect(fewer.changed).toEqual(['ontology/reads/ask-figures.yaml'])
    expect(askedBy(fewer.model, fewer.model.agents.figures!)).toEqual(all.filter((id) => id !== 'complaint'))
    const more = ask(fewer.files, 'figures', all)
    expect(more.changed).toEqual(['ontology/reads/ask-figures.yaml'])
    expect([...askedBy(more.model, more.model.agents.figures!)].sort()).toEqual([...all].sort())
  })

  test('none of them: the agent loses the read, and the read stays for whoever wants it', () => {
    const { model, changed } = ask(FIGURES, 'figures', [])
    expect(changed).toEqual(['agents/figures.yaml'])
    expect(model.agents.figures!.tools ?? []).toEqual([])
    expect(Object.keys(model.reads)).toEqual(Object.keys(modelOf(FIGURES).reads))
  })

  test('that another agent asks too: that one keeps its tables, and this one gets a read of its own', () => {
    const read = new TextDecoder().decode(FIGURES.get('ontology/reads/ask-figures.yaml')!)
    const narrow = read.replace(/limit: \d+/, 'limit: 50\n  behind: 15m').replace(/^description: .*\n/m, '')
    expect(narrow).toContain('behind: 15m')
    const shared = withFile(withFile(FIGURES, 'ontology/reads/ask-figures.yaml', narrow), 'agents/second.yaml', agent('second', 'Second one', '[read:ask-figures]'))
    const { files, model } = ask(shared, 'second', ['order', 'customer'])
    expect(askedBy(model, model.agents.figures!)).toEqual(all)
    expect(askedBy(model, model.agents.second!).sort()).toEqual(['customer', 'order'])
    expect(model.agents.second!.tools).toEqual(['read:ask-second'])
    // nobody has said that this one may give more
    const { question: _, ...others } = model.reads['ask-figures']!.call as { question: string[] }
    expect(others).toMatchObject({ limit: 50, behind: '15m' })
    expect(model.reads['ask-second']).toMatchObject({ call: others, title: model.reads['ask-figures']!.title, state: 'draft' })
    expect(model.reads['ask-second']).not.toHaveProperty('description')
    expect(rightOf(files, { part: 'agents', id: 'second' }, 'ask-second')).toBe('allowed')
    expect(rightOf(files, { part: 'agents', id: 'figures' }, 'ask-second')).toBe('nobody')
    expect(errorsOf(files)).toEqual(errorsOf(shared))
  })
})

test('tables of two databases become two reads, because one question goes to one of them', () => {
  const [path, bytes] = [...SALES].find(([one]) => one.startsWith('ontology/objects/'))!
  const text = new TextDecoder().decode(bytes)
  const connections = new TextDecoder().decode(SALES.get('connections.yaml'))
  const two = withFile(withFile(SALES, path, text.replace('connection: warehouse', 'connection: archive')), 'connections.yaml', `${connections.trimEnd()}\n  archive: { kind: sql, title: Archive, access: itself }\n`)
  const { model } = ask(two, 'helper')
  expect(Object.values(model.reads).filter(({ call }) => 'question' in call).map(({ connection }) => connection).sort()).toEqual(['archive', 'warehouse'])
  expect(model.agents.helper!.tools).toHaveLength(2)
})

test('more tables of one database than an agent can be told of are refused with the number', () => {
  const [path, bytes] = [...SALES].find(([one]) => one.startsWith('ontology/objects/'))!
  const text = new TextDecoder().decode(bytes)
  const id = /^id: (.+)$/m.exec(text)![1]!
  let files = SALES
  for (let at = 1; at <= 60; at++) files = withFile(files, path.replace(id, `${id}-${at}`), text.replace(/^id: .+$/m, `id: ${id}-${at}`).replace(/^title: .+$/m, `title: Table ${at}`))
  const model = modelOf(files)
  expect(letAsk(t, { files, model }, model.agents.helper!, Object.keys(model.objects), DAY)).toEqual({ ok: false, tooMany: 60 })
})
