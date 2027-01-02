/** What is new in Cowork (LST-6, #2406) calls each place as the app does, so that a person finds it. Its other bold words begin a line and are no names. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { GUIDE_FILES } from '../guides'

const PLACES = ['All work', 'Overviews', 'Pull requests', 'Security', 'Wikis', 'Toolkit', 'Help', en['cloud.tour.inHelp'], 'Look back', 'VS Code in the browser', 'Share', 'Publish', 'Put the app on your phone', 'Talk', 'Profile and sessions', 'Language of the app', 'Are we affected?', 'Rules for messages', 'Benefit']

test('the places that the page names in bold are in the app by that name', () => {
  const text = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES['whats-new-cowork']), 'utf8')
  const words = new Set<string>(Object.values(en))
  expect(PLACES.filter((name) => !text.includes(`**${name}**`))).toEqual([])
  expect(PLACES.filter((name) => !words.has(name))).toEqual([])
})
