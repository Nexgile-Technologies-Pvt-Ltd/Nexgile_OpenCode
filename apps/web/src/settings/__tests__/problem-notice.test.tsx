/** The words of a refusal in a dialog, also on a page that belongs to no organisation, such as the operators' page of the hosted Runtimes: it said "Something went wrong" there before the dialog was open. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ProblemNotice } from '../components/ProblemNotice'
import type { SettingsProblem } from '../settings-errors'

setupI18n()
const said = (problem: SettingsProblem | null) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ProblemNotice problem={problem} inline /></I18nextProvider>)

test('outside of an organisation nothing is said while there is no problem, and a problem without the way to its usage page', () => {
  expect(said(null)).toBe('')
  const markup = said({ key: 'studio.hosted.watch.noRuntime', usageLink: true })
  expect(markup).toContain(i18n.t('studio.hosted.watch.noRuntime'))
  expect(markup).not.toContain('<a')
})
