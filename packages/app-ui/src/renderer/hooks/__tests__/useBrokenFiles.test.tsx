/** The person hears once of each file of the app that could not be read (#2305). */
import { expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { BrokenFilesText, watchBrokenFiles, type BrokenFileNotice } from '../useBrokenFiles'

const file = (name: string, isReplaced = false): BrokenFileNotice => ({ name, path: `/home/ada/.nexgile-opencode/${name}`, isReplaced })
const settled = () => new Promise(resolve => setTimeout(resolve, 5))

test('each file is told once, when the lists are read and when the person comes back', async () => {
  const page = new EventTarget()
  let files: BrokenFileNotice[] | Error = []
  const told: string[][] = []
  const stop = watchBrokenFiles(news => told.push(news.map(({ name }) => name)), async () => { if (files instanceof Error) throw files; return files }, page, 1)
  const comesBack = async () => { page.dispatchEvent(new Event('focus')); await settled() }
  await settled()
  expect(told).toEqual([])
  files = [file('labels/config.json')]
  await comesBack()
  await comesBack()
  expect(told).toEqual([['labels/config.json']])
  files = [file('labels/config.json', true), file('preferences.json')]
  await comesBack()
  expect(told).toEqual([['labels/config.json'], ['labels/config.json', 'preferences.json']])
  // Repaired, and an old server or one that is away
  files = []
  await comesBack()
  files = new Error('No such channel')
  await comesBack()
  stop()
  files = [file('views.json')]
  await comesBack()
  expect(told).toHaveLength(2)
})

test('nobody is told after the window went to another workspace', async () => {
  let answer = (_: BrokenFileNotice[]): void => {}
  const told: unknown[] = []
  const page = new EventTarget()
  const stop = watchBrokenFiles(news => told.push(news), () => new Promise(resolve => { answer = resolve }), page, 60_000)
  page.dispatchEvent(new Event('focus'))
  stop()
  answer([file('preferences.json')])
  await settled()
  expect(told).toEqual([])
})

test('the notice names three files and says what becomes of them', () => {
  const t = ((key: string, { count }: { count?: number } = {}) => `${key}${count === undefined ? '' : ` ${count}`}`) as unknown as TFunction
  const text = (files: BrokenFileNotice[]) => renderToStaticMarkup(<BrokenFilesText files={files} t={t} />).replace(/<\/(?:li|ul|p)>/g, '|').replace(/<[^>]+>/g, '')
  expect(text([file('a.json')])).toBe('a.json||toast.brokenFiles.still|')
  expect(text([file('a.json', true)])).toBe('a.json||toast.brokenFiles.replaced|')
  expect(text([file('a.json', true), file('b.json')])).toBe('a.json|b.json||toast.brokenFiles.still|')
  expect(text(['a', 'b', 'c', 'd', 'e'].map(name => file(name)))).toBe('a|b|c|toast.brokenFiles.more 2||toast.brokenFiles.still|')
})
