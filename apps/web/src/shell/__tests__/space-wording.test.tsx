/**
 * ADR 0014: a page of a personal space never calls it an organisation.
 *
 * - The mechanism (`space-wording.tsx`), on the real i18next and react-i18next: under `SpaceWording personal` every
 *   lookup reads the `_personalSpace` variant of a key when there is one, plural forms included, and the key itself
 *   when there is none; under an organisation nothing changes.
 * - The guard, on en.json: every sentence that reads wrong in a personal space has a personal wording, or is in
 *   `space-wording-keeps.ts` with the reason it needs none. That is a sentence that says "organisation", one that is
 *   given the open space's name (a personal space is shown as "Personal", and "Workspaces of Personal" is not a
 *   sentence), and one that speaks of teammates, other members or admins. A new one fails here until someone decides
 *   which it is. That is every sentence, the shared app's included: a workspace page shows the shared app
 *   (packages/app-ui) in the browser, where its Settings pages once still said "Organisation skills".
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createInstance, type i18n as I18n } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider, initReactI18next, useTranslation } from 'react-i18next'
import { KEY_CONTEXTS, PERSONAL_SPACE_CONTEXT } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { cloudWorkspaceI18n, noAiI18n, everySpaceWording, personalSpaceI18n, SpaceWording, spaceWording, usePageWording, withPersonalSpaceContext, wordingOf, wordingOfSpace } from '../space-wording'
import { KEEPS_ORGANISATION_WORDING, KEEP_REASONS } from './space-wording-keeps'

const STRINGS = {
  'web.x.intro': 'What this organisation uses.',
  'web.x.intro_personalSpace': 'What your personal space uses.',
  'web.x.same': 'Nothing to show.',
  'web.x.limit': '{{max}} tokens in this organisation.',
  'web.x.limit_personalSpace': '{{max}} tokens in your personal space.',
  'web.x.count_one': '{{count}} workspace in this organisation',
  'web.x.count_other': '{{count}} workspaces in this organisation',
  'web.x.count_personalSpace_one': '{{count}} workspace of yours',
  'web.x.count_personalSpace_other': '{{count}} workspaces of yours',
  'web.x.kind_service': 'A service token',
  'web.x.asks': 'Ask the agent, or write it here.',
  'web.x.asks_noAi': 'Write it here.',
  'web.x.made_one': '{{count}} task. Give it to an agent.',
  'web.x.made_other': '{{count}} tasks. Give them to an agent.',
  'web.x.made_noAi_one': '{{count}} task. Take it.',
  'web.x.made_noAi_other': '{{count}} tasks. Take them.',
  'app.x.scope': 'Every workspace of {{name}}',
  'app.x.scope_cloudWorkspace': 'The whole workspace of {{name}}',
}

/** An instance set up as the app's (`i18nInitOptions`): flat dotted keys, English, no escaping, ready at once. */
function instance(): I18n {
  const i18n = createInstance()
  void i18n.use(initReactI18next).init({ lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false }, initAsync: false, resources: { en: { translation: STRINGS } } })
  return i18n
}

function Probe() {
  const { t } = useTranslation()
  return (
    <ul>
      <li>{t('web.x.intro')}</li>
      <li>{t('web.x.same')}</li>
      <li>{t('web.x.limit', { max: 5 })}</li>
      <li>{t('web.x.count', { count: 1 })}</li>
      <li>{t('web.x.count', { count: 3 })}</li>
      <li>{t('web.x.kind', { context: 'service' })}</li>
      <li>{t('web.x.missing', 'A default')}</li>
    </ul>
  )
}

const lines = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map(m => m[1])

function render(personal: boolean, i18n = instance()): (string | undefined)[] {
  return lines(
    renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <SpaceWording personal={personal}>
          <Probe />
        </SpaceWording>
      </I18nextProvider>,
    ),
  )
}

describe('the words of an organisation that uses no AI', () => {
  test('a page reads them where there are some, and its own wording elsewhere', () => {
    const base = instance()
    const [there, inPersonalSpace] = [noAiI18n(base), noAiI18n(personalSpaceI18n(base))]
    for (const i18n of [there, inPersonalSpace]) {
      expect(i18n.t('web.x.asks')).toBe('Write it here.')
      expect(i18n.getFixedT('en')('web.x.asks')).toBe('Write it here.')
      expect(i18n.t('web.x.limit', { max: 5 })).toContain('5')
      expect([1, 3].map(count => i18n.t('web.x.made', { count }))).toEqual(['1 task. Take it.', '3 tasks. Take them.'])
      expect(i18n.t('web.x.missing', 'A default')).toBe('A default')
      expect(noAiI18n(i18n)).toBe(i18n)
    }
    expect(there.t('web.x.intro')).toBe('What this organisation uses.')
    expect(inPersonalSpace.t('web.x.intro')).toBe('What your personal space uses.')
    expect(base.t('web.x.asks')).toBe('Ask the agent, or write it here.')
  })

  test('none of them speaks of an agent, a model or AI, and each is another sentence than the one it stands for', () => {
    const strings = en as Record<string, string>
    const own = Object.keys(strings).filter(key => key.endsWith('_noAi'))
    expect(own.length).toBeGreaterThan(20)
    expect(own.filter(key => /\bagents?\b|\bAI\b|\bmodels?\b|\bcowork\b/i.test(strings[key]!))).toEqual([])
    expect(own.filter(key => strings[key] === strings[key.replace(/_noAi$/, '')])).toEqual([])
  })
})

describe('the words of a cloud workspace', () => {
  test('the shared app reads them where there are some, and the page\'s own wording elsewhere', () => {
    const base = instance()
    const inOrganisation = cloudWorkspaceI18n(base)
    const inPersonalSpace = cloudWorkspaceI18n(personalSpaceI18n(base))
    for (const i18n of [inOrganisation, inPersonalSpace]) {
      expect(i18n.t('app.x.scope', { name: 'Mira' })).toBe('The whole workspace of Mira')
      expect(i18n.getFixedT('en')('app.x.scope', { name: 'Mira' })).toBe('The whole workspace of Mira')
      expect(i18n.t('web.x.same')).toBe('Nothing to show.')
      expect(i18n.t('web.x.missing', 'A default')).toBe('A default')
      expect(cloudWorkspaceI18n(i18n)).toBe(i18n)
    }
    expect(inOrganisation.t('web.x.intro')).toBe('What this organisation uses.')
    expect(inPersonalSpace.t('web.x.intro')).toBe('What your personal space uses.')
    // The pages around the app keep theirs
    expect(base.t('app.x.scope', { name: 'Mira' })).toBe('Every workspace of Mira')
    expect(personalSpaceI18n(base).t('app.x.scope', { name: 'Mira' })).toBe('Every workspace of Mira')
  })

  test('no sentence of the shared app promises something for all workspaces there', () => {
    // A cloud workspace is a container of its own: its global settings reach no other workspace
    const keeps: Record<string, string> = {
      'cloud.agents.group.other': 'the list of the organisation\'s workspaces',
      'cloud.agents.switcher.all': 'the link to that list',
      'cloud.agents.title': 'the title of that list',
      'cloud.browser.forAll.shared': 'an administrator shares a sign-in of the browser, which the platform gives to the other workspaces too',
      'cloud.browser.forAll.text': 'the same',
      'cloud.browser.signInOwnOfAll': 'a site that takes a sign-in only from where it was made',
      'cloud.line.why.all': 'why a request waits in line: the workspaces that the organisation may run at once',
      'cloud.newWorkspace.back': 'the link back to that list',
      'cloud.rights.allWorkspaces': 'the link to that list, from a workspace that is closed',
      'cloud.tour.overviews': 'the step of the tour that shows the pages which go over them',
      'cloud.tour.work': 'the step of the tour that shows the list of the chats in them',
      'cloud.workspace.startup.allWorkspaces': 'the link to that list',
      'dialog.reset.workspaces': 'the reset of the desktop app',
      'projectSettings.atOnce.machines_one': 'the plan of an organisation counts the machines of all its workspaces together',
      'projectSettings.atOnce.machines_other': 'the same',
      'sendResource.noOtherWorkspacesAvailable': 'about the person\'s other workspaces',
      'sendToWorkspace.noRemoteWorkspaces': 'about the person\'s other workspaces',
      'settings.account.cloud.otherWorkspaces': 'about the person\'s other workspaces',
      'settings.enterprise.audit.allWorkspaces': 'a filter of the desktop app\'s own log',
    }
    const strings = en as Record<string, string>
    const speaks = Object.keys(strings).filter(key => /\b(?:all|every|any|each|other) workspaces?\b/i.test(strings[key]!))
      .filter(key => !/^(?:web|specs|builtIn\.(?:settings|cowork))\.|_(?:personalSpace|cloudWorkspace)$/.test(key))
    expect(speaks.filter(key => !(key in keeps) && !(`${key}_cloudWorkspace` in strings))).toEqual([])
    expect(Object.keys(keeps).filter(key => !speaks.includes(key))).toEqual([])
    expect(Object.keys(strings).filter(key => key.endsWith('_cloudWorkspace') && /\b(?:all|every|any|each|other) workspaces?\b/i.test(strings[key]!))).toEqual([])
  })

  test('no sentence promises a Save dialog there: a browser saves what a page offers as a download', () => {
    const strings = en as Record<string, string>
    const promise = /\bsave dialog\b|\bpick where each\b/i
    const speaks = Object.keys(strings).filter(key => !/^(?:web|specs)\./.test(key) && promise.test(strings[key]!))
    expect(speaks).toContain('artifacts.capabilities.ask.downloads')
    expect(speaks.filter(key => key.endsWith('_cloudWorkspace') || !(`${key}_cloudWorkspace` in strings))).toEqual([])
  })
})

describe('SpaceWording', () => {
  test('in a personal space every lookup reads the personal wording where there is one', () => {
    expect(render(true)).toEqual([
      'What your personal space uses.',
      // No second wording: the sentence reads the same in both
      'Nothing to show.',
      '5 tokens in your personal space.',
      '1 workspace of yours',
      '3 workspaces of yours',
      // A context the caller names itself wins
      'A service token',
      'A default',
    ])
  })

  test('in an organisation nothing changes', () => {
    expect(render(false)).toEqual(['What this organisation uses.', 'Nothing to show.', '5 tokens in this organisation.', '1 workspace in this organisation', '3 workspaces in this organisation', 'A service token', 'A default'])
  })

  test('the personal instance is the same instance in every other way, and there is one per base', () => {
    const base = instance()
    const personal = personalSpaceI18n(base)
    expect(personalSpaceI18n(base)).toBe(personal)
    expect(personalSpaceI18n(personal)).toBe(personal)
    expect(personal.t('web.x.intro')).toBe('What your personal space uses.')
    expect(base.t('web.x.intro')).toBe('What this organisation uses.')
    expect(personal.getFixedT('en')('web.x.limit', { max: 2 })).toBe('2 tokens in your personal space.')
    expect(personal.language).toBe('en')
    expect(personal.store).toBe(base.store)
    // An event asked for through it is the base's event
    let heard = ''
    personal.on('languageChanged', lng => {
      heard = lng
    })
    void base.changeLanguage('en-GB')
    expect(heard).toBe('en-GB')
    expect(personal.language).toBe('en-GB')
    expect(personal.t('web.x.intro')).toBe('What your personal space uses.')
  })

  test('a React root of its own (the shared app) has the wording of the page that mounts it', () => {
    const base = instance()
    // What a page under a personal space's route reads its words from, and hands to the root it mounts
    let pages: I18n | undefined
    let hooks: I18n | undefined
    function Page() {
      pages = usePageWording()
      hooks = useTranslation().i18n
      return null
    }
    renderToStaticMarkup(
      <I18nextProvider i18n={base}>
        <SpaceWording personal>
          <Page />
        </SpaceWording>
      </I18nextProvider>,
    )
    expect(pages).toBe(personalSpaceI18n(base))
    expect(pages!.t('web.x.intro')).toBe('What your personal space uses.')
    // The hook's `i18n` says the same, but is an object of react-i18next's own: not the one to hand on
    expect(hooks!.t('web.x.intro')).toBe('What your personal space uses.')
    expect(hooks).not.toBe(pages)
    // The other root has no provider of the page's around it: by itself it reads the organisation's wording
    expect(lines(renderToStaticMarkup(<Probe />))[0]).toBe('What this organisation uses.')
    expect(lines(renderToStaticMarkup(wordingOf(pages!)(<Probe />))).slice(0, 4)).toEqual([
      'What your personal space uses.',
      'Nothing to show.',
      '5 tokens in your personal space.',
      '1 workspace of yours',
    ])
    // A page of an organisation hands on the instance as it is, and a page under no provider hands on nothing
    expect(lines(renderToStaticMarkup(wordingOf(base)(<Probe />)))[0]).toBe('What this organisation uses.')
    expect(lines(renderToStaticMarkup(wordingOf(undefined)(<Probe />)))[0]).toBe('What this organisation uses.')
  })

  test('the workspace page mounts the shared app, and a creation\'s view, with its own wording', () => {
    const source = readFileSync(resolve(import.meta.dir, '../../pages/WorkspaceAppPage.tsx'), 'utf-8')
    const mounts = [...source.matchAll(/await (mountApp|mountArtifactWebView)\((.*)\)/g)]
    expect(mounts.map(mount => mount[1])).toEqual(['mountArtifactWebView', 'mountApp'])
    for (const mount of mounts) expect(mount[2]).toContain('{ wrap }')
    expect(source).toContain('const wrap = wordingOf(cloudWorkspaceI18n(props.current.wording ?? i18n))')
    expect(source).toContain('const wording = usePageWording()')
  })

  test('spaceWording() asks for the same wording where no route does it: a list across spaces, or i18n.t', () => {
    const { t } = instance()
    expect(t('web.x.intro', spaceWording({ personal: true }))).toBe('What your personal space uses.')
    expect(t('web.x.limit', { ...spaceWording({ personal: true }), max: 9 })).toBe('9 tokens in your personal space.')
    for (const space of [{ personal: false }, {}, null, undefined]) expect(t('web.x.intro', spaceWording(space))).toBe('What this organisation uses.')
    expect(spaceWording({ personal: true })).toEqual({ context: PERSONAL_SPACE_CONTEXT })
    expect(KEY_CONTEXTS).toContain(PERSONAL_SPACE_CONTEXT)
  })

  test('spaceWording() words a sentence for its own space also on a page of the other kind', () => {
    // The inbox of a person in their personal space lists an organisation's notification, and the other way round
    function Row({ personal }: { personal: boolean }) {
      const { t } = useTranslation()
      return <li>{t('web.x.limit', { ...spaceWording({ personal }), max: 4 })}</li>
    }
    const html = (page: boolean, row: boolean) =>
      renderToStaticMarkup(
        <I18nextProvider i18n={instance()}>
          <SpaceWording personal={page}>
            <Row personal={row} />
          </SpaceWording>
        </I18nextProvider>,
      )
    expect(lines(html(true, false))).toEqual(['4 tokens in this organisation.'])
    expect(lines(html(false, true))).toEqual(['4 tokens in your personal space.'])
    expect(lines(html(true, true))).toEqual(['4 tokens in your personal space.'])
    expect(lines(html(false, false))).toEqual(['4 tokens in this organisation.'])
  })

  test('a space is found by its id, and a sentence about every space says "space" once one of them is personal', () => {
    const spaces = [{ orgId: 'a', personal: true }, { orgId: 'b' }]
    expect(wordingOfSpace(spaces, 'a')).toEqual({ context: PERSONAL_SPACE_CONTEXT })
    for (const id of ['b', 'c', null, undefined]) expect(wordingOfSpace(spaces, id)).toEqual({ context: undefined })
    expect(wordingOfSpace(undefined, 'a')).toEqual({ context: undefined })
    expect(everySpaceWording(spaces)).toEqual({ context: PERSONAL_SPACE_CONTEXT })
    const none: ({ orgId: string; personal?: boolean }[] | null | undefined)[] = [[{ orgId: 'b' }], [], null, undefined]
    for (const list of none) expect(everySpaceWording(list)).toEqual({ context: undefined })
  })

  test('the context is added to each form of a t() call', () => {
    expect(withPersonalSpaceContext(['k'])).toEqual(['k', { context: 'personalSpace' }])
    expect(withPersonalSpaceContext(['k', { max: 1 }])).toEqual(['k', { context: 'personalSpace', max: 1 }])
    expect(withPersonalSpaceContext(['k', { context: 'service' }])).toEqual(['k', { context: 'service' }])
    // What spaceWording() answers for an organisation: no context, which the page's own does not replace
    expect(withPersonalSpaceContext(['k', { context: undefined }])).toEqual(['k', { context: undefined }])
    expect(withPersonalSpaceContext(['k', 'Default'])).toEqual(['k', { defaultValue: 'Default', context: 'personalSpace' }])
    expect(withPersonalSpaceContext(['k', 'Default', { max: 1 }])).toEqual(['k', { defaultValue: 'Default', context: 'personalSpace', max: 1 }])
  })
})

const STRINGS_EN = en as Record<string, string>
const SUFFIX = `_${PERSONAL_SPACE_CONTEXT}`
const PLURAL = /_(?:zero|one|two|few|many|other)$/
const SAYS_ORGANISATION = /organi[sz]ation/i
/** The open space's name, handed to a sentence. In a personal space that is the word "Personal", not a name. */
const NAMES_THE_SPACE = /\{\{\s*(?:org|orgName|organisation)\s*\}\}/
/** The other people of a space: a personal space has none, and nobody in it has a role below owner. */
const SPEAKS_OF_OTHERS = /\b(?:your team|the team|team's|teammates?|colleagues?|every member|other members|an admin|admins|admin or owner|owner or admin|admin or studio approver)\b/i
/** Whether a sentence reads wrong in a personal space as it is, so needs a second wording or a reason for none. */
const readsWrongInPersonalSpace = (text: string) => SAYS_ORGANISATION.test(text) || NAMES_THE_SPACE.test(text) || SPEAKS_OF_OTHERS.test(text)
/** What a personal wording must not call the space ("your organisations", the person's others, is not that). */
const CALLS_IT_AN_ORGANISATION = /\b(?:this|your|the) organi[sz]ation(?!s)/i

const isVariant = (key: string) => key.replace(PLURAL, '').endsWith(SUFFIX)
/** `a.b_personalSpace` for `a.b`, `a.b_personalSpace_one` for `a.b_one`. */
function variantOf(key: string): string {
  const plural = key.match(PLURAL)?.[0] ?? ''
  return `${plural ? key.slice(0, -plural.length) : key}${SUFFIX}${plural}`
}

describe('the wording of a personal space in en.json', () => {
  const keys = Object.keys(STRINGS_EN)
  const variants = keys.filter(isVariant)

  test('every sentence that says "organisation", names the space or speaks of its other people has a personal wording, or a recorded reason for none', () => {
    const undecided = keys.filter(key => !isVariant(key) && readsWrongInPersonalSpace(STRINGS_EN[key]!) && !(variantOf(key) in STRINGS_EN) && !(key in KEEPS_ORGANISATION_WORDING))
    // Each key here needs `<key>_personalSpace` in en.json, or an entry in space-wording-keeps.ts
    expect(undecided).toEqual([])
  })

  test('a kept sentence is a sentence that still reads wrong in a personal space, has no personal wording, and names its reason', () => {
    for (const [key, reason] of Object.entries(KEEPS_ORGANISATION_WORDING)) {
      expect({ key, exists: key in STRINGS_EN, says: readsWrongInPersonalSpace(STRINGS_EN[key] ?? ''), variant: variantOf(key) in STRINGS_EN, reason: reason in KEEP_REASONS }).toEqual({ key, exists: true, says: true, variant: false, reason: true })
    }
  })

  test('a personal wording has its base key, keeps its placeholders, differs from it, and never calls the space an organisation, names it or speaks of other people in it', () => {
    expect(variants.length).toBeGreaterThan(100)
    const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([\w.]+)/g)].map(m => m[1]).sort()
    for (const key of variants) {
      const base = key.replace(SUFFIX, '')
      const text = STRINGS_EN[key]!
      expect({ key, base: base in STRINGS_EN }).toEqual({ key, base: true })
      expect({ key, same: text === STRINGS_EN[base] }).toEqual({ key, same: false })
      expect({ key, calls: CALLS_IT_AN_ORGANISATION.test(text) }).toEqual({ key, calls: false })
      expect({ key, names: NAMES_THE_SPACE.test(text), others: SPEAKS_OF_OTHERS.test(text) }).toEqual({ key, names: false, others: false })
      // Every value the base sentence is given still has a place, except a name the personal wording does not need
      const extra = placeholders(text).filter(name => !placeholders(STRINGS_EN[base]!).includes(name))
      expect({ key, extra }).toEqual({ key, extra: [] })
    }
  })

  test('code that translates without the hook asks for the space\'s wording when its sentences have one', () => {
    // `i18n.t` is outside `SpaceWording`. A file that calls it, and names a sentence with a personal wording itself or
    // through a module it imports, must pass spaceWording(), wordingOfSpace() or everySpaceWording()
    const src = resolve(import.meta.dir, '..', '..')
    const based = [...new Set(variants.map(key => key.replace(SUFFIX, '').replace(PLURAL, '')))]
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') walk(path)
        } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path)
      }
    }
    walk(src)
    const read = (path: string) => readFileSync(path, 'utf-8')
    /** The keys a file names: whole ones, and the fixed start of one built at run time (`web.a.${b}`). */
    const namedIn = (text: string) => ({
      whole: [...text.matchAll(/['"`]((?:web|cloud|specs|studio|skillInfo)\.[\w.-]+)['"`]/g)].map(m => m[1]!),
      starts: [...text.matchAll(/`((?:web|cloud|specs|studio|skillInfo)\.[\w.-]*)\$\{/g)].map(m => m[1]!),
    })
    /** The modules of this app a file imports, as files. */
    const importsOf = (file: string, text: string) =>
      [...text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]
        .map(m => resolve(file, '..', m[1]!))
        .flatMap(base => [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')])
        .filter(path => files.includes(path))
    const personalIn = (text: string) => {
      const { whole, starts } = namedIn(text)
      return based.filter(key => whole.includes(key) || starts.some(start => key.startsWith(start)))
    }
    const missed: string[] = []
    let checked = 0
    for (const file of files) {
      const text = read(file)
      if (!/\bi18n\.t\(/.test(text)) continue
      checked++
      if (/\b(?:spaceWording|wordingOfSpace|everySpaceWording)\(/.test(text)) continue
      const found = [...personalIn(text), ...importsOf(file, text).flatMap(path => personalIn(read(path)))]
      if (found.length > 0) missed.push(`${relative(src, file).replace(/\\/g, '/')}: ${[...new Set(found)].slice(0, 3).join(', ')}`)
    }
    expect(checked).toBeGreaterThan(5)
    expect(missed).toEqual([])
  })

  test('the shared app translates a sentence with a personal wording through the hook, never through i18n.t', () => {
    // The workspace page wraps the shared app's root in its own wording (`wordingOf`), which reaches `useTranslation`
    // and not the bare `i18n.t`. So no file of the shared app may name such a sentence and call `i18n.t` with it
    const src = resolve(import.meta.dir, '../../../../../packages/app-ui/src')
    const based = new Set(variants.map(key => key.replace(SUFFIX, '').replace(PLURAL, '')))
    const missed: string[] = []
    let checked = 0
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules' && name !== 'playground') walk(path)
          continue
        }
        if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) continue
        const text = readFileSync(path, 'utf-8')
        if (!/\bi18n\.t\(/.test(text)) continue
        checked++
        const file = relative(src, path).replace(/\\/g, '/')
        // What i18n.t is handed: a whole key, or the fixed start of one built at run time
        for (const call of text.matchAll(/\bi18n\.t\(\s*([^)]*)/g)) {
          for (const named of call[1]!.matchAll(/['"`]([\w.-]+)['"`]/g)) {
            if (based.has(named[1]!)) missed.push(`${file}: ${named[1]}`)
          }
          for (const start of call[1]!.matchAll(/`([\w.-]+)\$\{/g)) {
            const hit = [...based].find(key => key.startsWith(start[1]!))
            if (hit) missed.push(`${file}: ${start[1]}… (${hit})`)
          }
        }
      }
    }
    walk(src)
    expect(checked).toBeGreaterThan(5)
    expect(missed).toEqual([])
  })
})
