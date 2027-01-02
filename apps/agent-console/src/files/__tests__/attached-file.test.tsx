/** That a sentence stands in a letter that came as a file, and the way to that file (docs/agents/letters-in-files.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/index.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { AttachedFile, type AttachedFileProps } from '../AttachedFile.tsx'

function read(language: Language, file: AttachedFileProps['file']): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(<ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}><AttachedFile area="service" run="run-1" file={file} /></ConsoleProvider>)
}
const words = (markup: string): string => markup.replace(/<[^>]*>/g, '').trim()

test('its name leads to the file among those of the case', () => {
  const markup = read('en', { id: 'file-1', name: 'letter.pdf' })
  expect(words(markup)).toBe('It stands in the attached file letter.pdf')
  expect(markup).toContain('href="/agents/areas/service/runs/run-1/files/file-1"')
  expect(words(read('de', { id: 'file-1', name: 'Brief.pdf' }))).toBe('Es steht in der angehängten Datei Brief.pdf')
})
test('who may not read it gets no name and no link, and a letter that stands in the mail says nothing', () => {
  expect(words(read('en', { id: 'file-1', name: null }))).toBe('It stands in an attached file.')
  expect(read('en', { id: 'file-1', name: null })).not.toContain('href')
  expect(read('en', null)).toBe('')
})
test('a name that turns the text around or brings a tag does nothing here', () => {
  expect(read('en', { id: 'file-1', name: 'a\u202Egnp.exe <b>' })).not.toMatch(/\u202E|<b>/u)
})
