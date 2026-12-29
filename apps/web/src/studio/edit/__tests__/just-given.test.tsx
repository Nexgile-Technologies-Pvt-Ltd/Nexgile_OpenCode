/** A value that was just written is not called missing until the package is checked again. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const FLOW = 'workflows/refund.yaml'
const set = (files: PackageFiles, path: string[], value: Json): PackageFiles => {
  const done = edit(files, { do: 'setField', file: FLOW, path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const formOf = (files: PackageFiles, checkedFiles: PackageFiles | undefined) => {
  const editing = { files, checkedFiles, model: readPackage(files).package.model, findings: checkPackage(checkedFiles ?? files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(), run: () => null } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={FLOW} path={['kept', 'rounds']} title="Refund" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
const MISSING = 'The field &quot;keep&quot; is missing.'
const empty = set(example('refund'), ['kept', 'rounds'], {})
const given = set(empty, ['kept', 'rounds', 'keep'], '30d')

test('"is missing" of the check before is not said of a value that stands there now', () => {
  // the word "Missing" at the field says it, so the sentence was not there before either
  expect(formOf(empty, empty)).not.toContain(MISSING)
  expect(checkPackage(empty).findings.some(({ message }) => message.includes('"keep" is missing'))).toBe(true)
  expect(formOf(given, empty)).not.toContain(MISSING)
  expect(formOf(given, given)).not.toContain('data-field-problem')
})

test('what is wrong with a value stays until the check after the next word', () => {
  const wrong = set(empty, ['kept', 'rounds', 'keep'], 'thirty')
  expect(formOf(wrong, wrong)).toContain('data-field-problem')
  expect(formOf(given, wrong)).toContain('data-field-problem')
  expect(formOf(wrong, undefined)).toContain('data-field-problem')
})
