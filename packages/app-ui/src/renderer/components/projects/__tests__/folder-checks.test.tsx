/** "Before you start" of a new workstream: what the check of its folder says. */
import { expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { FolderChecks } from '../CreateProjectDialog'

setupI18n()

const check = { path: '/data/workspace/e2e', readable: true, isGitRepository: true, problems: [], checkedAt: 0 }

const words = (refusal: string | null) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}><FolderChecks check={check} refusal={refusal} /></I18nextProvider>,
)

test('a folder nobody can trust says that no thread can start in it, before the workstream is made (#1259)', () => {
  expect(words('Only a connected repository can be trusted in the cloud.')).toContain('Threads can&#x27;t start in this folder. Only a connected repository can be trusted in the cloud. You can still create the workstream.')
  expect(words(null)).not.toContain('Threads can')
})
