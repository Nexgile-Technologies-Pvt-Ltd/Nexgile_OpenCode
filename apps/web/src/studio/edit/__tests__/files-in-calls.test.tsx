/** Files in the call of a read and of an action (FIL-5): where the form offers them, and what they are called there. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { groupsOfWord } from '@nexgile/agent-spec/new-parts'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const FETCH = 'ontology/reads/get-document.yaml'
const FILE_IT = 'ontology/actions/file-contract.yaml'
const signed = example('signed-contract')
const without = (file: string, path: (string | number)[]): PackageFiles => {
  const done = edit(signed, { do: 'setField', file, path, value: undefined as unknown as Json })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const formOf = (files: PackageFiles, file: string, hasFiles: boolean) => {
  const { model } = readPackage(files).package
  const editing = { files, model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(hasFiles ? ['fil'] : []), run: () => null } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={[]} title="It" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
const offersAs = (html: string) => html.includes('data-more-field="as"') || html.includes('data-field="call.as"')

test('how a file is sent stands there in words, and is offered only where files are switched on', () => {
  const html = formOf(signed, FILE_IT, true)
  expect(html).toContain('How a file is sent')
  expect(/<option value="multipart"[^>]*>([^<]*)</.exec(html)?.[1]?.toLowerCase()).toBe('in a form with parts')
  // what a file has already stays without the switch
  expect(offersAs(formOf(signed, FILE_IT, false))).toBe(true)
  const plain = without(FILE_IT, ['call', 'as'])
  expect([offersAs(formOf(plain, FILE_IT, true)), offersAs(formOf(plain, FILE_IT, false))]).toEqual([true, false])
})

test('an answer that is a file is one of the ways to read it, only where files are switched on', () => {
  const offers = (files: PackageFiles, hasFiles: boolean) => formOf(files, FETCH, hasFiles).includes('>With a file</option>')
  expect(offers(signed, false)).toBe(true)
  const done = edit(signed, { do: 'setField', file: FETCH, path: ['call', 'answer'], value: { kind: 'text', limit: 100 } })
  if (!done.ok) throw new Error(done.problem.message)
  expect([offers(done.files, true), offers(done.files, false)]).toEqual([true, false])
})

test('files in ServiceNow, in SharePoint and on a server are ways to read and to act, only where files are switched on', () => {
  const contracts = example('contract-changes')
  const html = formOf(contracts, 'ontology/actions/add-to-ticket.yaml', true)
  for (const word of ['Put a file there', 'Make a folder', 'Take a file away', 'A record of ServiceNow', 'When a file with this name is there already', 'Keep both side by side']) expect([word, html.includes(word)]).toEqual([word, true])
  // what a file has already stays without the switch, and nothing else is offered
  const off = formOf(contracts, 'ontology/actions/add-to-ticket.yaml', false)
  expect(['Put a file there', 'Make a folder', 'Take a file away'].map((word) => off.includes(word))).toEqual([true, false, false])
  const reads = (hasFiles: boolean) => ['Which files are there', 'One file<'].map((word) => formOf(contracts, 'ontology/reads/find-ticket.yaml', hasFiles).includes(word))
  expect([reads(true), reads(false)]).toEqual([[true, true], [false, false]])
  expect(['sftp', 'app', 'tables', 'http'].map((kind) => groupsOfWord('connections', ['connections', 'archive', 'kind'], kind))).toEqual([['fil'], ['cnx'], ['dat'], undefined])
})

describe('for how long the files of a case are kept (FIL-7)', () => {
  const HEAD = 'agent-package.yaml'
  const label = 'How long files of a case are kept after its end'
  const keeps = (value: string): PackageFiles => {
    const done = edit(example('refund'), { do: 'setField', file: HEAD, path: ['keep_files'], value })
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }

  test('is a field of the head of a package where files are switched on, and shows in any case when the package has it', () => {
    expect(formOf(example('refund'), HEAD, true)).toContain(label)
    expect(formOf(example('refund'), HEAD, false)).not.toContain(label)
    expect(formOf(keeps('30d'), HEAD, false)).toContain(label)
  })

  test('is whole days, and says so', () => {
    const wrong = (value: string) => checkPackage(keeps(value)).findings.filter(({ path }) => path[0] === 'keep_files').map(({ message }) => message)
    expect(wrong('30d')).toEqual([])
    for (const value of ['48h', '20m']) expect(wrong(value)).toEqual(['Write whole days. For example "30d".'])
    for (const value of ['0d', 'for ever', '99999d']) expect(wrong(value)).toHaveLength(1)
  })
})
