/** The desktop app's strings without those of the web pages (`vite/desktop-strings.ts`). */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build, type Rollup } from 'vite'
import { DYNAMIC_KEYS, ownerOfKey } from '@nexgile/shared/i18n/prefixes'
import { desktopMessages, desktopStrings } from '../desktop-strings'

const MESSAGES = {
  'chat.send': 'Send',
  'cloud.workspaces.title': 'Workspaces',
  'specs.flow.quick': 'Quick',
  'specs.review': 'Review',
  'specs.review.start': 'Start a review',
  'specs.workItems.count_one': '{{count}} item',
  'specs.workItems.count_other': '{{count}} items',
  'studio.trend.fell.cost': 'Cost fell',
  'studio.trend.title': 'Trend',
  'tray.open': 'Open',
  'web.files.tooLarge': 'This file is too large',
  'web.files.tooLarge_personalSpace': 'This file is too large for your space',
  'web.title': 'The shell',
}

describe('desktopMessages', () => {
  test('the words of Specs, Studio and the web shell stay out, all others stay in, also those that nobody names', () => {
    expect(Object.keys(desktopMessages(MESSAGES, []))).toEqual(['chat.send', 'cloud.workspaces.title', 'specs.flow.quick', 'specs.review', 'tray.open'])
  })

  test('one that a module of the app names comes with its plural forms and its other wordings, and one that is put together with all of its beginning', () => {
    const code = ["t('web.files.tooLarge')", 't("specs.workItems.count", { count })', 't(`studio.trend.fell.${what}`)']
    const kept = desktopMessages(MESSAGES, code)
    for (const key of ['web.files.tooLarge', 'web.files.tooLarge_personalSpace', 'specs.workItems.count_one', 'specs.workItems.count_other', 'studio.trend.fell.cost'] as const) expect(kept[key]).toBe(MESSAGES[key])
    for (const key of ['web.title', 'studio.trend.title', 'specs.review.start']) expect(kept).not.toHaveProperty([key])
  })
})

describe('in a real build', () => {
  // a folder that is reached through a link, as each one below /tmp is on a Mac: Vite names the modules by their real place
  const made = mkdtempSync(join(tmpdir(), 'desktop-strings-'))
  const root = join(made, 'link')
  mkdirSync(join(made, 'real'))
  symlinkSync(join(made, 'real'), root, 'junction')
  afterAll(() => rmSync(made, { recursive: true, force: true }))
  const file = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
    return join(root, name)
  }

  test('two windows share the strings, and a page that is loaded later names its own', async () => {
    const localeFile = file('locales/en.json', JSON.stringify(MESSAGES))
    file('registry.js', "import en from './locales/en.json'\nexport const t = (key) => en[key]\n")
    file('later.js', "import { t } from './registry.js'\nexport const later = () => t('web.files.tooLarge')\n")
    const main = file('main.js', "import { t } from './registry.js'\nconsole.log(t('chat.send'))\nimport('./later.js').then(({ later }) => console.log(later()))\n")
    const other = file('other.js', "import { t } from './registry.js'\nconsole.log(t('studio.trend.title'))\n")
    const { output } = await build({ configFile: false, logLevel: 'silent', root, plugins: [desktopStrings(localeFile)], build: { write: false, sourcemap: true, rollupOptions: { input: { main, other } } } }) as Rollup.RollupOutput
    const chunks = output.filter((one): one is Rollup.OutputChunk => one.type === 'chunk')
    const literals = chunks.flatMap(({ code }) => [...code.matchAll(/JSON\.parse\(((["'`])(?:(?!\2)[^\\]|\\.)*\2)\)/g)].map((match) => match[1]!))
    expect(literals).toHaveLength(1)
    const kept = JSON.parse(runInNewContext(literals[0]!) as string) as object
    expect(Object.keys(kept)).toEqual(['chat.send', 'cloud.workspaces.title', 'specs.flow.quick', 'specs.review', 'studio.trend.title', 'tray.open', 'web.files.tooLarge', 'web.files.tooLarge_personalSpace'])
    expect(chunks.some(({ code }) => code.includes('__NEXGILE_LOCALE'))).toBe(false)
  }, 60_000)
})

describe('the app of this repository', () => {
  const REPO = resolve(import.meta.dir, '../../../..')

  test('each key of the web pages that a module of the desktop app puts together is one that the build sees', () => {
    const messages = JSON.parse(readFileSync(join(REPO, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    const lost = Object.entries(DYNAMIC_KEYS)
      .filter(([key, by]) => ['web', 'specs', 'studio'].includes(ownerOfKey(key) ?? '') && /^(?:apps\/electron|packages\/(?:app-ui|ui))\//.test(by))
      .flatMap(([pattern, by]) => {
        // the module alone, as it is written: another one that names the same words may go
        const kept = desktopMessages(messages, [readFileSync(join(REPO, by), 'utf8')])
        const isOne = new RegExp(`^${pattern.split('*').map((part) => part.replaceAll('.', '\\.')).join('.+')}$`)
        const all = Object.keys(messages).filter((key) => isOne.test(key))
        return all.length === 0 ? [`${pattern}: no words`] : all.filter((key) => !(key in kept))
      })
    expect(lost).toEqual([])
  })

  test('the build uses it, before the plugin that reads JSON', () => {
    expect(readFileSync(join(REPO, 'apps/electron/vite.config.ts'), 'utf8')).toMatch(/plugins: \[\s*(?:\/\/[^\n]*\s*)?desktopStrings\(\),/)
  })
})
