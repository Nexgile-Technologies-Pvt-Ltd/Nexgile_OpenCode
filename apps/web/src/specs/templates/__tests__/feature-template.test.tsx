/**
 * DPH-2: the pure parts of the Templates page with tabs. Every kind of template is behind one tab, the address names
 * the tab, each thing that a page made from a template will lack is a sentence with its line, and the text of a feature
 * goes through the page view without a change to a line that nobody touched.
 */
import { describe, expect, test } from 'bun:test'
import { SPEC_LANGUAGES, TEMPLATE_GROUPS } from '@nexgile/platform-client'
import { parseSpecMarkdown, serializeSpecDoc } from '@nexgile/spec-editor'
import { builtInFeatureTemplate, FEATURE_TEMPLATE_MAX_BYTES, featureTemplateProblems } from '@nexgile/spec-model/feature-template'
import { templateGroup } from '@nexgile/spec-model/templates'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { TEMPLATE_TABS, templatesPath, templateTabOf } from '../../paths'
import { placeOfLine, problemWords } from '../FeatureTemplateCard'
import { canBePage } from '../TemplatePage'
import { keepTemplates, readTemplates } from '../kept-template'
import { TAB_TEMPLATES, TEMPLATE_TAB_KEYS } from '../TemplateTabs'
import { templateLimit } from '../use-template'

const strings = en as Record<string, string>

describe('the tabs of the Templates page', () => {
  test('stand in the order in which people write the pages, each with a name', () => {
    expect(TEMPLATE_TABS.map(tab => strings[TEMPLATE_TAB_KEYS[tab]])).toEqual(['Product page', 'Feature', 'Change', 'Design', 'Work item', 'Test'])
  })

  test('every kind of template is behind exactly one of them, and what is open first is of that kind', () => {
    expect(Object.values(TAB_TEMPLATES).map(({ group }) => group).sort()).toEqual([...TEMPLATE_GROUPS].sort())
    for (const { group, first } of Object.values(TAB_TEMPLATES)) expect(templateGroup(first)).toBe(group)
  })

  test('the address names the tab; without one, or with one that is not there, the first is open', () => {
    for (const tab of TEMPLATE_TABS) expect(templateTabOf(new URL(templatesPath('acme-dev', 'IA', tab), 'http://x').search)).toBe(tab)
    for (const search of ['', '?tab=', '?tab=Feature', '?tab=constructor', '?other=feature']) expect(templateTabOf(search)).toBe('product')
  })
})

describe('the template of a feature on the page', () => {
  test('may be as long as the server takes it', () => {
    expect(templateLimit('feature')).toBe(FEATURE_TEMPLATE_MAX_BYTES)
  })

  test('what a page will lack is a sentence, with the line and the words that it is about', () => {
    const say = (template: string) => featureTemplateProblems(template).map(problem => {
      const { key, values = {} } = problemWords(problem)
      expect(strings[key], key).toBeTruthy()
      const said = strings[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String((values as Record<string, unknown>)[name]))
      expect(said).not.toContain('undefined')
      return said
    })
    expect(say('')).toEqual(['They start with their name and nothing else.'])
    const odd = '# {{title}}\n\n## Requirements\n\n{{owner}} decides on REQ-ABC-001.\n\n| a | b |\n| 1 | 2 |\n'
    expect(say(odd)).toEqual([
      'Nothing fills in {{owner}} in line 5: it stays on every page as it is.',
      'REQ-ABC-001 in line 5 would be the same on every page. Write {{prefix}} in its place, so that each page has its own numbers.',
      'The table in line 7 is broken: its rows need as many cells as its head, and a line of dashes under the head.',
    ])
    expect(say('# {{title}}\n\n## Overview\n')).toEqual(['They have no section for requirements: nothing on them is counted, checked or tested as a requirement.'])
  })

  test('a line that a sentence names is found in the text', () => {
    const text = 'one\ntwo\n\nfour'
    expect([1, 2, 3, 4].map(line => text.slice(...placeOfLine(text, line)))).toEqual(['one', 'two', '', 'four'])
    expect(placeOfLine(text, 9)).toEqual([text.length, text.length])
  })

  test('our text in each language, and a text of a team, stand in the page view as they were written', () => {
    const own = '# {{title}}\r\n\r\n* one\r\n+ two\r\n\r\n| a | b |\r\n|---|:-:|\r\n| {{prefix}} | <role> |\r\n\r\n```\n{{x}}\n```'
    for (const text of [...SPEC_LANGUAGES.map(language => builtInFeatureTemplate(language)), own, '', '\n\n']) {
      expect(canBePage(text)).toBe(true)
      expect(serializeSpecDoc(parseSpecMarkdown(text, 'feature').doc)).toBe(text)
    }
  })
})

describe('the unsaved text of a feature', () => {
  const store = () => {
    const held = new Map<string, string>()
    return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
  }

  test('waits in the tab for the person who wrote it, with what it was made from, and for nobody else', () => {
    const tab = store()
    const mine = { 'project:feature': { text: '# {{title}} 🧾\n', madeFrom: '2026-12-30T17:00:00.000Z' }, 'org:feature': { text: '', madeFrom: null } }
    keepTemplates('u1.o:p', { ...mine, 'project:spec-tasks': { text: 'in a text box', madeFrom: null } }, tab)
    expect(readTemplates('u1.o:p', tab)).toEqual(mine)
    expect(readTemplates('u2.o:p', tab)).toEqual({})
    expect(readTemplates('u1.o:p2', tab)).toEqual({})
    // a sign-out takes every key of this beginning away
    expect([...tab.held.keys()].every(key => key.startsWith('nexgile.web.typed.'))).toBe(true)
    keepTemplates('u1.o:p', {}, tab)
    expect(tab.held.size).toBe(0)
  })

  test('what somebody else put there is no text of theirs', () => {
    const tab = store()
    keepTemplates('u', { 'project:feature': { text: 'x', madeFrom: null } }, tab)
    const [key] = [...tab.held.keys()]
    for (const odd of ['{', 'null', '[]', '7', '{"project:feature":"x"}', '{"project:feature":{"text":1,"madeFrom":null}}', '{"project:feature":{"text":"x"}}', '{"other":{"text":"x","madeFrom":null}}', '{"project:feature":null}']) {
      tab.setItem(key!, odd)
      expect(readTemplates('u', tab), odd).toEqual({})
    }
  })
})
