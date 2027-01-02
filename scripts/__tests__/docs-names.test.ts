/**
 * Whoever reads "open **Releases**, press **Activate**" looks for these words (END-5, #2215). So each name of a page, a button, a field or a choice in docs/agents and in the guides of the
 * company map (PRV-5, #2480) stands on a screen in just these words, and where a sentence of the Console or of Studio speaks of a part, it has the name that the page "New parts" gives it, and not the one of the settings file.
 * A guide that leads through the pages of another program names its buttons too: they stand in the list below.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { AREA_PARTS } from '@nexgile/agent-spec/parts'

const PARTS = Object.values(AREA_PARTS)
const ROOT = new URL('../../', import.meta.url)
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8')
const textsIn = (path: string): Record<string, string> => JSON.parse(read(path))
const CONSOLE = textsIn('apps/agent-console/src/i18n/locales/en.json')
const GERMAN = textsIn('apps/agent-console/src/i18n/locales/de.json')
const EVERY = textsIn('packages/shared/src/i18n/locales/en.json')
const WEB = Object.fromEntries(Object.entries(EVERY).filter(([key]) => /^(studio|web|companyMap|cloud)\./.test(key)))

/** What stands on the pages of other programs, in the guides that lead through them. `*`: all of it, because such a guide is about their pages. */
const OF_OTHERS: Record<string, readonly string[] | '*'> = {
  'alerts.md': ['Incoming Webhooks', 'Add New Webhook'],
  'cloud-checks.md': ['Cognitive Services Language Reader'],
  'content-systems.md': '*',
  'document-systems.md': '*',
  'file-systems.md': '*',
  'google-workspace.md': '*',
  'message-systems.md': '*',
  'microsoft-365.md': '*',
  'slack-channel.md': '*',
  'social-systems.md': '*',
  'teams-channel.md': '*',
  // languages, and a page of GitHub
  'program-libraries.md': ['TypeScript', 'C#', 'Artifacts'],
  // what a person presses in their own mail program
  'came-in.md': ['Forward'],
  'passed-on.md': ['Forward', 'Forward as attachment'],
  // made up for the walk, and written by whoever follows it
  'local-stack.md': ['Find a shipment'],
  'questions-in-20-minutes.md': ['Orders', 'Turnover'],
}
/** On a page that the Runtime itself makes, or only the beginning of what stands there. */
const ALSO: readonly string[] = ['Yes, link both', 'The old one ends at once', 'Up to an amount', 'Agents at']

const plain = (text: string): string => text.replace(/<\/?\w+>|[…`]/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.:,;?!]$/, '')
const GAP = /\{\{?[^}]*\}?\}/
/** Whether a name stands on one of these screens. "+ Filter" has a sign for its plus, and "Settings → Data" is a way over two pages. */
function namesOn(shown: readonly string[]): (name: string) => boolean {
  const asItStands = new Set(shown.map(plain))
  const withAValue = shown.filter((text) => GAP.test(text) && text.length < 120 && text.split(GAP).join('').replace(/[^a-z]/gi, '').length >= 4)
    .map((text) => new RegExp(`^${plain(text).split(GAP).map((part) => part.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')).join('.+')}$`))
  const isShown = (name: string): boolean => asItStands.has(name) || withAValue.some((one) => one.test(name))
  return (name) => isShown(name) || name.split(' → ').every((step) => isShown(plain(step.replace(/^\+ /, ''))))
}

const BEFORE = ['press(?:es|ed|ing)?', 'opens?', 'pages?', 'buttons?', 'under', 'chooses?', 'tab', 'box', 'switch(?:es)? on', 'turns? (?:on|off)', 'card', 'fields?', 'window', 'dialog', 'view', 'menu', 'parts?', 'called', 'named', 'ticks?', 'with', 'and', 'or', 'on', 'the']
const NAME = new RegExp(`(?:\\b(?:${BEFORE.join('|')})|\\*\\*,)\\s+(?=\\*\\*([^*\\n]+(?:\\n[^*\\n]+)?)\\*\\*)`, 'g')

function goneIn(folder: string, files: readonly string[], isThere: (name: string) => boolean): { gone: string[]; count: number } {
  let count = 0
  const gone: string[] = []
  for (const file of files) {
    const others = OF_OTHERS[file] ?? []
    if (others === '*') continue
    const guide = read(`${folder}/${file}`).replace(/```[\s\S]*?```/g, (code) => code.replace(/[^\n]/g, ' '))
    for (const match of guide.matchAll(NAME)) {
      const name = plain(match[1]!.replace(/\n\s*/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
      if (!/^[A-Z"+]/.test(name)) continue
      count += 1
      if (!others.includes(name) && !isThere(name)) gone.push(`${folder}/${file}:${guide.slice(0, match.index).split('\n').length} ${name}`)
    }
  }
  return { gone, count }
}
const guidesIn = (folder: string): string[] => readdirSync(new URL(folder, ROOT)).filter((name) => name.endsWith('.md'))

test('each page, button and field that a guide names is there in just these words', () => {
  const { gone, count } = goneIn('docs/agents', guidesIn('docs/agents'), namesOn([...Object.values(CONSOLE), ...Object.values(WEB), ...PARTS.map(({ title }) => title.en), ...ALSO]))
  expect(gone).toEqual([])
  expect(count).toBeGreaterThan(600)
})

test('the same in the guides of the company map, which lead through the whole product', () => {
  const { gone, count } = goneIn('docs/cloud', guidesIn('docs/cloud').filter((name) => name.startsWith('company-map')), namesOn([...Object.values(EVERY), ...Object.values(CONSOLE)]))
  expect(gone).toEqual([])
  expect(count).toBeGreaterThan(120)
})

test('a part has the name in every sentence that it has on the page "New parts"', () => {
  const kinds = [
    { texts: CONSOLE, rx: /\bparts? [“"]([^”"{]+)[”"]/g, names: PARTS.map(({ title }) => title.en) },
    { texts: WEB, rx: /\bparts? [“"]([^”"{]+)[”"]/g, names: PARTS.map(({ title }) => title.en) },
    { texts: GERMAN, rx: /\bTeil(?:s|e|en)? [„“"]([^“”"{]+)[“”"]/g, names: PARTS.map(({ title }) => title.de) },
  ]
  // "grpc" is no part of an area: only the settings file of the whole program has it
  const wrong = kinds.flatMap(({ texts, rx, names }) => Object.entries(texts).flatMap(([key, text]) => [...text.matchAll(rx)].filter(([, name]) => name !== 'grpc' && !names.includes(name!)).map(([, name]) => `${key}: ${name}`)))
  expect(wrong).toEqual([])
})
