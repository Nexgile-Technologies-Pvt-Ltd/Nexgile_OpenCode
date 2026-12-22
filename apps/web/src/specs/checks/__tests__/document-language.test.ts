/**
 * LNG-3: a German or French requirements document in the editor. Insert EARS criterion offers the six patterns in the
 * document's language and Insert requirement writes its words; a document that shows no language is read in the
 * project's; the Checks tab shows the language, lets a person who edits change it, and names the checks it lacks.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { buildRequirementsTemplate, earsPatterns, isStrictEars, parseRequirementsMd } from '@nexgile/spec-model/ears'
import { EARS_LANGUAGES, LANGUAGE_CHECKS, SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { DEFAULT_REQUIREMENTS_STANDARD } from '@nexgile/spec-model/requirement-ids'
import { en, render, textOf } from '../../__tests__/fixtures'
import { frontMatterRefusalKey } from '../../editor/status'
import { DocumentLanguage } from '../DocumentLanguage'
import { criteriaPlaceAt, earsCriterionText, insertEarsCriterion, requirementIdOfHeading, type EarsFields } from '../ears-insert'
import { forgetStandards, rememberStandard } from '../id-style'
import { partsOf } from '../InsertEarsMenu'
import { insertRequirement, languageOfDocument, requirementIdsOf, requirementPlace } from '../requirement-insert'
import { startSpecChecks } from '../runner'
import { checksStore, EMPTY_CHECKS_VIEW } from '../store'

const schema = specSchema('requirements')
const stateOf = (markdown: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })

function cursorAt(state: EditorState, text: string): EditorState {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at === -1 && node.isTextblock && node.textContent.includes(text)) at = pos + 1
    return at === -1
  })
  if (at === -1) throw new Error(`no text ${text}`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))
}

const GERMAN = [
  '---',
  'language: de',
  '---',
  '',
  '# Anforderungsdokument: Kasse',
  '',
  '## Einleitung',
  '',
  'Kunden bezahlen in einem Schritt.',
  '',
  '## Anforderungen',
  '',
  '### Anforderung 1: Bezahlen',
  '',
  '**User Story:** Als Kunde möchte ich bezahlen, damit ich die Ware bekomme',
  '',
  '#### Akzeptanzkriterien',
  '',
  '1. WENN der Kunde bezahlt, MUSS das System innerhalb von 2 Sekunden die Bestellnummer anzeigen',
  '2. FALLS die Karte abgelehnt wird, DANN MUSS das System den Grund anzeigen',
  '',
].join('\n')

const FILLED: Record<Exclude<SpecLanguage, 'en'>, Required<EarsFields>> = {
  de: { state: 'der Editor offline ist', trigger: 'der Kunde speichert', condition: 'die Karte abgelaufen ist', feature: 'der Export eingeschaltet ist', system: 'das System', response: 'eine Meldung anzeigen' } as Required<EarsFields>,
  fr: { state: "l'éditeur est hors ligne", trigger: 'le client enregistre', condition: 'la carte a expiré', feature: "l'export est activé", system: 'le système', response: 'afficher un message' } as Required<EarsFields>,
}

describe('Insert EARS criterion in the language of the document', () => {
  test('every pattern of every language asks for the parts its template has, and only those', () => {
    for (const language of SPEC_LANGUAGES) {
      for (const pattern of earsPatterns(language)) {
        const parts = partsOf(pattern.id, language)
        expect(parts.map((part) => EARS_LANGUAGES[language].parts[part])).toEqual(pattern.template.match(/<[^<>]+>/g)!)
        // the same fields as in English, in the order of the sentence
        expect([...parts].sort()).toEqual([...partsOf(pattern.id)].sort())
      }
    }
  })

  test('the six patterns, filled in, are in EARS form in their language', () => {
    for (const language of ['de', 'fr'] as const) {
      for (const { id } of earsPatterns(language)) {
        const text = earsCriterionText(id, FILLED[language], language)
        expect({ text, strict: isStrictEars(text, language) }).toEqual({ text, strict: true })
        expect(text).not.toContain('<')
      }
    }
  })

  test('the place is found under the German headings, and the criterion gets the next number', () => {
    const state = cursorAt(stateOf(GERMAN), 'FALLS die Karte')
    expect(languageOfDocument(state.doc)).toBe('de')
    const place = criteriaPlaceAt(state)!
    expect(place).toMatchObject({ requirement: 'Anforderung 1: Bezahlen', requirementId: '1', number: 3, criterionId: '1.3' })
    const after = state.apply(insertEarsCriterion(state, place, earsCriterionText('state', FILLED.de, 'de')))
    const markdown = serializeSpecDoc(after.doc)
    expect(markdown).toContain('\n3. SOLANGE der Editor offline ist, MUSS das System eine Meldung anzeigen\n')
    // the rest is untouched, and the new one passes the form check
    expect(markdown.replace('3. SOLANGE der Editor offline ist, MUSS das System eine Meldung anzeigen\n', '')).toBe(GERMAN)
    expect(runSpecChecks([{ kind: 'requirements', markdown }]).findings.filter((f) => f.source === 'ears')).toEqual([])
  })

  test('a requirement heading in German, French or with a stable ID is one; a section and the criteria heading are not', () => {
    expect(requirementIdOfHeading('Anforderung 3: Titel')).toBe('3')
    expect(requirementIdOfHeading('Exigence 2 : titre')).toBe('2')
    expect(requirementIdOfHeading('REQ-KS-004: Titel')).toBe('REQ-KS-004')
    for (const text of ['Akzeptanzkriterien', "Critères d'acceptation", 'Anforderungen', 'Exigences', 'Einleitung', 'Verhalten und Regeln']) expect(requirementIdOfHeading(text)).toBeNull()
  })
})

describe('Insert requirement in the language of the document', () => {
  const insert = (markdown: string, project?: SpecLanguage, style: 'numbered' | 'stable' = 'numbered') => {
    const state = stateOf(markdown)
    const language = languageOfDocument(state.doc, project)
    const after = state.apply(insertRequirement(state, requirementPlace(state.doc, style, language), language))
    return { markdown: serializeSpecDoc(after.doc), selected: after.doc.textBetween(after.selection.from, after.selection.to), doc: after.doc }
  }

  test('a German document: the next number, the German headings, and its title selected', () => {
    const { markdown, selected, doc } = insert(GERMAN)
    expect(selected).toBe('<Titel der Anforderung>')
    expect(requirementIdsOf(doc)).toEqual(['1', '2'])
    expect(markdown).toEndWith(['### Anforderung 2: <Titel der Anforderung>', '', `**User Story:** ${EARS_LANGUAGES.de.userStory}`, '', '#### Akzeptanzkriterien', '', `1. ${EARS_LANGUAGES.de.patterns.event.template}`, ''].join('\n'))
    expect(parseRequirementsMd(markdown).requirements.map((r) => [r.id, r.criteria.length])).toEqual([['1', 2], ['2', 1]])
  })

  test('a French document with stable IDs keeps them, with the space French puts before a colon', () => {
    const french = buildRequirementsTemplate({ featureName: 'Paiement', standard: { ...DEFAULT_REQUIREMENTS_STANDARD, requirementIds: 'stable', language: 'fr' } })
    const { markdown, selected } = insert(french)
    expect(selected).toBe("<titre de l'exigence>")
    expect(markdown).toMatch(/### REQ-[A-Z]+-002 : <titre de l'exigence>\n\n\*\*Récit utilisateur :\*\* En tant que/)
  })

  test('a document without requirements follows the project: its language, its ID style and a prefix from the title', () => {
    expect(insert('', 'de').markdown).toContain('Anforderung 1: <Titel der Anforderung>')
    expect(insert('', 'fr').markdown).toContain("Exigence 1 : <titre de l'exigence>")
    const stable = insert('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n\n## Anforderungen\n\n## Verhalten und Regeln\n\nRegeln.\n', 'en', 'stable')
    expect(stable.markdown).toMatch(/## Anforderungen\n\n### REQ-KS-001: <Titel der Anforderung>/)
    // it goes in the section, before what follows it
    expect(stable.markdown.indexOf('REQ-KS-001')).toBeLessThan(stable.markdown.indexOf('## Verhalten und Regeln'))
    // a document in English stays in English in a German project
    expect(insert('### Requirement 1: Sign in\n\n#### Acceptance Criteria\n\n1. THE system SHALL work\n', 'de').markdown).toContain('### Requirement 2: <requirement title>')
  })
})

describe('the language of the open document in the checks', () => {
  const DOCUMENT_ID = '00000000-0000-4000-8000-00000000d0c3'
  let stop: (() => void) | null = null
  beforeEach(() => forgetStandards())
  afterEach(() => {
    stop?.()
    stop = null
    forgetStandards()
  })

  /** An editor that only holds a document; the checks run in this thread. */
  function start(markdown: string, standard: () => Promise<unknown>) {
    let state = stateOf(markdown)
    const editor = {
      get state() {
        return state
      },
      isDestroyed: false,
      view: { dispatch: (tr: Parameters<EditorState['apply']>[0]) => (state = state.apply(tr)), focus() {} },
      on() {},
      off() {},
      registerPlugin: (plugin: EditorState['plugins'][number]) => (state = state.reconfigure({ plugins: [...state.plugins, plugin] })),
      unregisterPlugin() {},
    }
    const ran: unknown[] = []
    const client = { run: async (files: Parameters<typeof runSpecChecks>[0], options: Parameters<typeof runSpecChecks>[1] = {}) => (ran.push(options.language), runSpecChecks(files, options)), restart() {}, close() {} }
    const api = { call: async (route: string) => (route === 'specs.writingStandard.get' ? standard() : Promise.reject(Object.assign(new Error(route), { status: 404 }))) }
    stop = startSpecChecks(editor as never, { orgId: 'o', projectId: 'p', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: client as never, api: api as never, t: (key, values) => en(key, values), report: () => {}, debounceMs: 5 })
    return ran
  }
  const language = () => checksStore.get(DOCUMENT_ID).language?.language
  async function until(check: () => boolean) {
    const started = Date.now()
    while (!check()) {
      if (Date.now() - started > 2000) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  test("a document that shows none is read in the project's, read once; one that says its own keeps it", async () => {
    start('Text.\n', async () => ({ requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'fr' }))
    await until(() => language() === 'fr')
    stop!()
    // the next document of the project knows it at once
    const ran = start('Text.\n', () => Promise.reject(new Error('not asked again')))
    await until(() => language() === 'fr')
    expect(ran).toEqual(['fr'])
    stop!()
    start(GERMAN, async () => ({}))
    await until(() => language() === 'de')
  })

  test('a project whose standard cannot be read is English, and the checks run', async () => {
    start('Text.\n', () => Promise.reject(new Error('offline')))
    await until(() => language() === 'en')
  })

  test('a language saved in this tab is read by the next run', async () => {
    rememberStandard('p', { requirementIds: 'numbered', language: 'de' })
    start('Text.\n', () => Promise.reject(new Error('not asked')))
    await until(() => language() === 'de')
  })
})

describe('the language in the Checks tab', () => {
  const editor = { isDestroyed: false, isEditable: true, state: stateOf(GERMAN) }
  const show = (view: Partial<Parameters<typeof DocumentLanguage>[0]['view']>, ctx: Record<string, unknown> = {}) =>
    render(createElement(DocumentLanguage, { ctx: { mode: 'editing', allowed: ['document.edit'], editor, ...ctx } as never, view: { ...EMPTY_CHECKS_VIEW, kind: 'requirements', language: { language: 'de', unavailable: [] }, ...view } as never }))

  test('a person who edits chooses it among the three, each named in itself', () => {
    const markup = show({})
    expect(markup).toContain('data-document-language-select')
    for (const [value, name] of [['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français']]) expect(markup).toMatch(new RegExp(`<option[^>]*value="${value}"[^>]*lang="${value}"[^>]*>${name}</option>|<option[^>]*lang="${value}"[^>]*value="${value}"[^>]*>${name}</option>`))
    expect(markup).toMatch(/<option[^>]*value="de"[^>]*selected/)
    expect(textOf(markup)).toContain(en('specs.productDocs.checks.language.hint'))
  })

  test('someone who reads, suggests or may not edit sees it as a sentence', () => {
    for (const ctx of [{ mode: 'viewing' }, { mode: 'suggesting' }, { allowed: ['document.suggest'] }, { editor: null }]) {
      const markup = show({}, ctx)
      expect(markup).not.toContain('<select')
      expect(textOf(markup)).toContain(en('specs.productDocs.checks.language.shown', { language: 'Deutsch' }))
    }
  })

  test('the checks the language does not have yet are named', () => {
    const text = (unavailable: readonly string[]) => textOf(show({ language: { language: 'fr', unavailable } as never }, { mode: 'viewing' }))
    expect(text(['vague'])).toContain('1 check is not available for Français yet: vague words.')
    expect(text(['vague', 'edgeCases', 'userStory'])).toContain('3 checks are not available for Français yet: vague words, missing edge cases, and the form of a user story.')
    for (const check of LANGUAGE_CHECKS) expect(en(`specs.productDocs.checks.language.check.${check}`)).not.toContain('specs.')
  })

  test('a language nobody can read is shown as written until one is chosen', () => {
    const markup = show({ language: { language: 'en', unavailable: [] }, findings: [{ code: 'SPEC_LANGUAGE_UNKNOWN', file: 'requirements', values: { value: 'es' } }] as never })
    expect(textOf(markup)).toContain('“es” (not known)')
    expect(markup).toMatch(/<option[^>]*value=""[^>]*selected/)
  })

  test('nothing for a document without a language of its own (a design), and typing into the front matter says where it is changed', () => {
    expect(show({ language: null })).toBe('')
    expect(frontMatterRefusalKey('requirements')).toBe('specs.productDocs.checks.language.usePanel')
    expect(frontMatterRefusalKey('bugfix')).toBe('specs.productDocs.checks.language.usePanel')
    expect(frontMatterRefusalKey('steering')).toBe('specs.productDocs.frontMatter.usePanel')
    expect(frontMatterRefusalKey('skill')).toBe('specs.skills.usePanel')
    expect(en('specs.productDocs.checks.language.usePanel')).not.toContain('specs.')
  })
})

