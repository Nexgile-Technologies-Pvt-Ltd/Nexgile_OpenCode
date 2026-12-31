/** The files that a step wrote (#2215): their names on the card of the step, the way to each in the Console, and what stands there where Studio does not know the way. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { addressOf, runsAtOf, WrittenFiles } from '../WrittenFiles'
import { step, tried } from './made-up'

setupI18n()
const FILES = [{ run: 'run-1', file: 'file-7', name: 'turnover-2026-12.json' }, { run: 'run-1', file: 'file-8', name: '<b>Page</b>.html' }]
const html = (runsAt: string | null, { written: files } = step({ key: 'write', kind: 'agent', written: FILES })) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><WrittenFiles files={files} runsAt={runsAt} /></I18nextProvider>)
const words = (markup: string) => markup.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

test('each name leads to its file in the Console, in a new tab, and is no markup', () => {
  const markup = html('https://agents.acme.test/areas/try-out/runs')
  expect([...markup.matchAll(/href="([^"]*)" target="_blank" rel="noopener noreferrer"/g)].map(([, to]) => to)).toEqual(['https://agents.acme.test/areas/try-out/runs/run-1/files/file-7', 'https://agents.acme.test/areas/try-out/runs/run-1/files/file-8'])
  expect(words(markup)).toBe('Files that it wrote turnover-2026-12.json , in the Console of this Runtime (opens a new tab) &lt;b&gt;Page&lt;/b&gt;.html , in the Console of this Runtime (opens a new tab) Each opens in the Console of the Runtime. You need a role there to see it.')
})

test('without the address of the Console the names stand there, with the words where to look', () => {
  expect(html(null)).not.toContain('<a ')
  expect(words(html(null))).toBe('Files that it wrote turnover-2026-12.json &lt;b&gt;Page&lt;/b&gt;.html Look at them in the Console of the Runtime, under Files. You need a role there to see them.')
  // nothing was written, or the Runtime is older and does not say it
  expect([html(null, step({ key: 'a', kind: 'agent', written: [] })), html(null, step({ key: 'a', kind: 'agent' }))]).toEqual(['', ''])
})

test('the way follows the area of the try and the settings of its Runtime, whatever stands in the numbers', () => {
  const one = tried()
  expect(runsAtOf(one)).toBeNull()
  expect(runsAtOf({ ...one, area: 'a b', runtime: { ...one.runtime, console: 'https://agents.acme.test/' } })).toBe('https://agents.acme.test/areas/a%20b/runs')
  expect(addressOf('https://agents.acme.test/areas/a/runs', { run: '../x', file: 'a/b?c' })).toBe('https://agents.acme.test/areas/a/runs/..%2Fx/files/a%2Fb%3Fc')
})
