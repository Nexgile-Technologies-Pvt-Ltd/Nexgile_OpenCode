/**
 * SPC-08 step 3: front matter fields. `setFrontMatterFields` keeps keys it does not know, their order and comments,
 * and `parseSteeringContent` (the desktop's reader) reads back the fields that were set, for every steering and
 * product sample of SPC-15's corpus. Hostile front matter (an alias chain, 20 KB of text, not YAML) is never edited.
 * The starter documents of SPC-08 step 1 go through the codec byte for byte.
 */
import { describe, expect, it } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { parse } from 'yaml'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { DESIGN_SCOPES, newDesignDocMarkdown, STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { newSkillMarkdown } from '@nexgile/spec-model/skills'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import {
  FRONT_MATTER_EDIT_MAX_BYTES,
  FrontMatterNotEditable,
  bodyOfMarkdown,
  frontMatterChanges,
  frontMatterFieldIssues,
  frontMatterOfDoc,
  frontMatterOfMarkdown,
  frontMatterProblem,
  readFrontMatter,
  replaceFrontMatter,
  setFrontMatterFields,
  type FrontMatterFields,
} from '../front-matter.ts'
import { documentByteLimit, SPECS_MAX_DOCUMENT_BYTES, type SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { corpusFiles } from './corpus.ts'

/** A Markdown file with `raw` as its front matter. */
const withFrontMatter = (raw: string, body = '# Title\n') => `---\n${raw}\n---\n${body}`

/** The fields the desktop reads from front matter text. */
function desktopFields(raw: string): FrontMatterFields {
  const parsed = parseSteeringContent(withFrontMatter(raw))
  return {
    inclusion: parsed.inclusion,
    ...(parsed.fileMatchPattern ? { fileMatchPattern: parsed.fileMatchPattern } : {}),
    ...(parsed.description ? { description: parsed.description } : {}),
    ...(parsed.name ? { name: parsed.name } : {}),
  }
}

/** Ten anchors, each a list of ten aliases of the one before (the acceptance criterion's chain). */
function aliasChain(): string {
  const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
  for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array.from({ length: 10 }, () => `*a${i - 1}`).join(', ')}]`)
  return ['inclusion: always', ...lines].join('\n')
}

const FIELD_SETS: FrontMatterFields[] = [
  { inclusion: 'always' },
  { inclusion: 'manual' },
  { inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'] },
  { inclusion: 'fileMatch', fileMatchPattern: ['**/*.ts', 'docs/*.md'] },
  { inclusion: 'fileMatch', fileMatchPattern: ['src/{a,b}/*.ts'] },
  { inclusion: 'auto', description: 'REST API conventions: paths, errors, paging' },
  { inclusion: 'auto', description: 'Quotes " and colons: and # hashes', name: 'api-style' },
  { inclusion: 'manual', name: 'tech.notes' },
]

describe('setFrontMatterFields', () => {
  it('keeps an unknown key and a comment line while setting fileMatch (the acceptance criterion)', () => {
    const raw = '# Owned by the platform team\ninclusion: always\nowner: platform-team'
    const next = setFrontMatterFields(raw, { inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'] })
    expect(next).toBe('# Owned by the platform team\ninclusion: fileMatch\nowner: platform-team\nfileMatchPattern: src/**/*.ts')
    const parsed = parseSteeringContent(withFrontMatter(next))
    expect(parsed.inclusion).toBe('fileMatch')
    expect(parsed.fileMatchPattern).toEqual(['src/**/*.ts'])
    expect(parsed.warning).toBeUndefined()
  })

  it('keeps key order, trailing comments and the style of values it does not change', () => {
    const raw = 'description: "old" # what it is\nowner: [a, b] # list\ninclusion: manual\nextra:\n  nested: true'
    const next = setFrontMatterFields(raw, { inclusion: 'auto', description: 'new words' })
    expect(next).toBe('description: "new words" # what it is\nowner: [a, b] # list\ninclusion: auto\nextra:\n  nested: true')
    expect(desktopFields(next)).toEqual({ inclusion: 'auto', description: 'new words' })
  })

  it('removes patterns when leaving fileMatch, and description or name when emptied', () => {
    const raw = 'inclusion: fileMatch\nfileMatchPattern: "**/*.ts"\ndescription: x\nname: n\nowner: me'
    expect(setFrontMatterFields(raw, { inclusion: 'always', description: '  ', name: '' })).toBe('inclusion: always\nowner: me')
  })

  it('writes a pattern with a comma as a list, so the desktop does not split it', () => {
    const next = setFrontMatterFields('inclusion: always', { inclusion: 'fileMatch', fileMatchPattern: ['src/{a,b}/*.ts'] })
    expect(desktopFields(next).fileMatchPattern).toEqual(['src/{a,b}/*.ts'])
  })

  it('quotes values YAML would read otherwise (a glob starting with *, a description with a colon)', () => {
    const next = setFrontMatterFields(null, { inclusion: 'fileMatch', fileMatchPattern: ['**/*.ts'], description: 'a: b' })
    expect(parseSteeringContent(withFrontMatter(next)).warning).toBeUndefined()
    expect(desktopFields(next)).toEqual({ inclusion: 'fileMatch', fileMatchPattern: ['**/*.ts'], description: 'a: b' })
  })

  it('writes front matter for a document that has none, and for an empty block', () => {
    expect(setFrontMatterFields(null, { inclusion: 'manual' })).toBe('inclusion: manual')
    expect(setFrontMatterFields('', { inclusion: 'auto', description: 'd' })).toBe('inclusion: auto\ndescription: d')
    expect(setFrontMatterFields('# only a comment', { inclusion: 'manual' })).toBe('# only a comment\n\ninclusion: manual')
  })

  it('changes nothing when the fields are already so', () => {
    const raw = '# c\ninclusion: fileMatch # mode\nfileMatchPattern: ["a/*.ts", "b/*.ts"]\nowner: x'
    expect(setFrontMatterFields(raw, { inclusion: 'fileMatch', fileMatchPattern: ['a/*.ts', 'b/*.ts'] })).toBe(raw)
  })

  it('refuses an inclusion that is not one of the four', () => {
    expect(() => setFrontMatterFields(null, { inclusion: 'sometimes' as never })).toThrow(TypeError)
  })

  it('C19: reads an inclusion two people merged as unknown (Always for the desktop), and choosing a mode replaces it', () => {
    const raw = 'inclusion: manualuto # merged\ndescription: Rules for the API'
    const state = readFrontMatter(raw)
    expect(state).toEqual({ raw, fields: { inclusion: 'always', description: 'Rules for the API' }, problem: null, unknownInclusion: 'manualuto' })
    expect(parseSteeringContent(`---\n${raw}\n---\n`).inclusion).toBe('always')
    // choosing Always, what it already reads as, still writes it, and keeps the comment
    expect(setFrontMatterFields(raw, { inclusion: 'always', description: 'Rules for the API' })).toBe('inclusion: always # merged\ndescription: Rules for the API')
    expect(readFrontMatter(setFrontMatterFields(raw, { inclusion: 'manual', description: 'Rules for the API' })).unknownInclusion).toBeUndefined()
    expect(readFrontMatter('inclusion: Manual').unknownInclusion).toBe('Manual')
    expect(readFrontMatter('inclusion: 7').unknownInclusion).toBe('7')
    expect(readFrontMatter('inclusion: ~').unknownInclusion).toBe('')
    expect(readFrontMatter('owner: me').unknownInclusion).toBeUndefined()
    // front matter it cannot edit says nothing more than its problem
    expect(readFrontMatter('inclusion: [manualuto').unknownInclusion).toBeUndefined()
  })

  for (const fields of FIELD_SETS) {
    it(`gives the desktop back ${JSON.stringify(fields)} on every steering and product sample of the corpus`, () => {
      const samples = corpusFiles().filter((f) => f.kind === 'steering' || f.kind === 'product')
      expect(samples.length).toBeGreaterThanOrEqual(5)
      let edited = 0
      for (const sample of samples) {
        const raw = frontMatterOfMarkdown(sample.markdown)
        if (frontMatterProblem(raw) !== null) continue
        const next = setFrontMatterFields(raw, fields)
        expect({ sample: sample.name, fields: desktopFields(next) }).toEqual({ sample: sample.name, fields })
        // Every key the panel does not know is still there with its value, and every comment line
        const known = new Set(['inclusion', 'fileMatchPattern', 'description', 'name'])
        const others = (text: string | null) => Object.entries((parse(text ?? '') ?? {}) as Record<string, unknown>).filter(([key]) => !known.has(key))
        expect(others(next)).toEqual(others(raw))
        for (const line of (raw ?? '').split('\n').filter((l) => l.trimStart().startsWith('#'))) expect(next).toContain(line.trim())
        edited++
      }
      expect(edited).toBeGreaterThanOrEqual(5)
    })
  }
})

describe('hostile front matter', () => {
  it('reports the nested alias chain as too complex and refuses to edit it, quickly', () => {
    const raw = aliasChain()
    const started = performance.now()
    expect(frontMatterProblem(raw)).toBe('too_complex')
    expect(readFrontMatter(raw).problem).toBe('too_complex')
    expect(() => setFrontMatterFields(raw, { inclusion: 'manual' })).toThrow(FrontMatterNotEditable)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('reports 20 KB of front matter as too large without parsing it', () => {
    const raw = `inclusion: always\nnotes: "${'x'.repeat(20 * 1024)}"`
    expect(frontMatterProblem(raw)).toBe('too_large')
    expect(frontMatterProblem(`inclusion: always\nn: "${'é'.repeat(FRONT_MATTER_EDIT_MAX_BYTES / 2)}"`)).toBe('too_large')
    expect(frontMatterProblem(`inclusion: always\nn: "${'x'.repeat(FRONT_MATTER_EDIT_MAX_BYTES - 40)}"`)).toBeNull()
  })

  it('reports text that is not a YAML map, and duplicate keys, as invalid', () => {
    expect(frontMatterProblem('fileMatchPattern: **/*.ts')).toBe('invalid')
    expect(frontMatterProblem('- a\n- b')).toBe('invalid')
    expect(frontMatterProblem('just words')).toBe('invalid')
    expect(frontMatterProblem('inclusion: always\ninclusion: manual')).toBe('invalid')
    expect(frontMatterProblem('a: [1')).toBe('invalid')
  })

  it('still reads the fields the desktop would read from front matter it cannot edit, with its warning', () => {
    const state = readFrontMatter('inclusion: fileMatch\nfileMatchPattern: **/*.ts')
    expect(state.problem).toBe('invalid')
    expect(state.fields).toEqual({ inclusion: 'fileMatch', fileMatchPattern: ['**/*.ts'] })
    expect(state.warning).toContain('not valid YAML')
  })

  it('accepts no front matter, an empty block and a few aliases', () => {
    expect(frontMatterProblem(null)).toBeNull()
    expect(frontMatterProblem('')).toBeNull()
    expect(frontMatterProblem('base: &b [a]\nother: *b\ninclusion: manual')).toBeNull()
    expect(readFrontMatter(null)).toEqual({ raw: null, fields: { inclusion: 'always' }, problem: null })
  })
})

describe('frontMatterFieldIssues', () => {
  it('asks for patterns for fileMatch and a description for auto, and checks the name', () => {
    expect(frontMatterFieldIssues({ inclusion: 'fileMatch' })).toEqual(['patterns_required'])
    expect(frontMatterFieldIssues({ inclusion: 'fileMatch', fileMatchPattern: [' ', ''] })).toEqual(['patterns_required'])
    expect(frontMatterFieldIssues({ inclusion: 'auto', description: '  ' })).toEqual(['description_required'])
    expect(frontMatterFieldIssues({ inclusion: 'auto', description: 'API rules' })).toEqual([])
    expect(frontMatterFieldIssues({ inclusion: 'manual', name: 'bad name!' })).toEqual(['invalid_name'])
    expect(frontMatterFieldIssues({ inclusion: 'manual', name: 'tech.md' })).toEqual(['invalid_name'])
    expect(frontMatterFieldIssues({ inclusion: 'always', name: '' })).toEqual([])
  })
})

describe('frontMatterChanges', () => {
  it('names the fields that changed, never their values', () => {
    expect(frontMatterChanges('inclusion: always', 'inclusion: always')).toEqual([])
    expect(frontMatterChanges('inclusion: always', 'inclusion: fileMatch\nfileMatchPattern: "**/*.ts"')).toEqual(['inclusion', 'fileMatchPattern'])
    expect(frontMatterChanges('inclusion: auto\ndescription: a', 'inclusion: auto\ndescription: b')).toEqual(['description'])
    expect(frontMatterChanges('inclusion: manual', 'inclusion: manual\nname: x')).toEqual(['name'])
    expect(frontMatterChanges('inclusion: manual\nowner: a', 'inclusion: manual\nowner: b')).toEqual(['other'])
    expect(frontMatterChanges(null, 'inclusion: manual')).toEqual(['inclusion'])
    expect(frontMatterChanges('inclusion: manual', null)).toEqual(['inclusion'])
  })

  it('ignores a change of layout or comments only', () => {
    expect(frontMatterChanges('inclusion: manual', '# a comment\ninclusion:   manual')).toEqual([])
    expect(frontMatterChanges('inclusion: always', null)).toEqual([])
  })

  it('says other when text it cannot read safely changed and no known field did', () => {
    expect(frontMatterChanges(aliasChain(), `${aliasChain()}\nmore: 1`)).toEqual(['other'])
    expect(frontMatterChanges('inclusion: always\nbad: [', 'inclusion: always\nbad: [[')).toEqual(['other'])
    expect(frontMatterChanges('inclusion: always\nbad: [', 'inclusion: manual\nbad: [')).toEqual(['inclusion'])
  })
})

describe('frontMatterOfMarkdown', () => {
  it('finds front matter as parseSteeringContent does', () => {
    expect(frontMatterOfMarkdown('---\ninclusion: manual\n---\n# T\n')).toBe('inclusion: manual')
    expect(frontMatterOfMarkdown('﻿---\r\ninclusion: manual\r\nowner: x\r\n---\r\n# T\r\n')).toBe('inclusion: manual\nowner: x')
    expect(frontMatterOfMarkdown('# No front matter\n')).toBeNull()
    expect(frontMatterOfMarkdown('---\n---\n')).toBeNull()
  })

  it('bodyOfMarkdown is parseSteeringContent body, for every sample and starter document, without reading the YAML', () => {
    const texts = [
      ...corpusFiles().filter((f) => f.kind === 'steering' || f.kind === 'product').map((f) => f.markdown),
      ...STARTER_PROJECT_DOCS.map((d) => d.markdown),
      '\ufeff---\r\ninclusion: manual\r\n---\r\n# T\r\n',
      '# No front matter\n',
      '---\ninclusion: auto\n---',
      '---\n: : not yaml [\n---\nBody\n',
    ]
    for (const text of texts) expect(bodyOfMarkdown(text)).toBe(parseSteeringContent(text).body)
  })
})

describe('in a document', () => {
  const stateOf = (markdown: string, kind: SpecDocumentKind) => EditorState.create({ schema: specSchema(kind), doc: specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })

  it('replaces the front matter node and the body stays byte for byte', () => {
    const markdown = '---\n# keep me\ninclusion: always\nowner: platform-team\n---\n\n# Technology\n\nSome *text*.\n'
    const state = stateOf(markdown, 'steering')
    const raw = frontMatterOfDoc(state.doc)!
    const tr = state.tr
    replaceFrontMatter(tr, setFrontMatterFields(raw, { inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'] }))
    expect(serializeSpecDoc(tr.doc)).toBe('---\n# keep me\ninclusion: fileMatch\nowner: platform-team\nfileMatchPattern: src/**/*.ts\n---\n\n# Technology\n\nSome *text*.\n')
  })

  it('adds front matter to a document that has none', () => {
    const state = stateOf('# Notes\n\nText.\n', 'product')
    expect(frontMatterOfDoc(state.doc)).toBeNull()
    const tr = state.tr
    replaceFrontMatter(tr, setFrontMatterFields(null, { inclusion: 'manual' }))
    const out = serializeSpecDoc(tr.doc)
    expect(parseSteeringContent(out).inclusion).toBe('manual')
    expect(out.endsWith('# Notes\n\nText.\n')).toBe(true)
  })

  it('makes no step when the text is the same', () => {
    const state = stateOf('---\ninclusion: manual\n---\n# T\n', 'product')
    const tr = state.tr
    replaceFrontMatter(tr, 'inclusion: manual')
    expect(tr.docChanged).toBe(false)
  })

  it('refuses a kind without front matter', () => {
    const state = stateOf('# Requirements\n', 'requirements')
    expect(() => replaceFrontMatter(state.tr, 'inclusion: manual')).toThrow(TypeError)
  })
})

describe('the starter documents (SPC-08 step 1) in the editor', () => {
  it.each(STARTER_PROJECT_DOCS.map((d) => [d.name, d]))('%s goes through the codec byte for byte and keeps its front matter', (_name, doc) => {
    expect(roundTrip(doc.markdown, doc.kind)).toBe(doc.markdown)
    const parsed = parseSpecMarkdown(doc.markdown, doc.kind).doc
    expect(parsed.content?.[0]?.type).toBe('frontMatter')
    expect(frontMatterProblem(frontMatterOfMarkdown(doc.markdown))).toBeNull()
  })
})

describe('the system design templates (SPC-09 step 2) in the editor', () => {
  it.each(DESIGN_SCOPES.map((scope) => [scope]))('%s goes through the codec byte for byte and keeps its front matter', (scope) => {
    const markdown = newDesignDocMarkdown(scope, 'Billing')
    expect(roundTrip(markdown, 'system_design')).toBe(markdown)
    expect(parseSpecMarkdown(markdown, 'system_design').doc.content?.[0]?.type).toBe('frontMatter')
    expect(frontMatterProblem(frontMatterOfMarkdown(markdown))).toBeNull()
  })
})

describe('the skill starter (SSK-1) in the editor', () => {
  it('goes through the codec byte for byte and keeps its front matter', () => {
    const markdown = newSkillMarkdown({ name: 'write-api-errors', description: 'How we word "API errors".', category: 'design' }, 'Write API errors')
    expect(roundTrip(markdown, 'skill')).toBe(markdown)
    expect(parseSpecMarkdown(markdown, 'skill').doc.content?.[0]?.type).toBe('frontMatter')
    expect(frontMatterProblem(frontMatterOfMarkdown(markdown))).toBeNull()
  })
})

describe('documentByteLimit', () => {
  it('is 256 KB for product, steering, system design and skill documents and 512 KB for the others', () => {
    expect(documentByteLimit('steering')).toBe(256 * 1024)
    expect(documentByteLimit('product')).toBe(256 * 1024)
    expect(documentByteLimit('system_design')).toBe(256 * 1024)
    expect(documentByteLimit('skill')).toBe(256 * 1024)
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks'] as const) expect(documentByteLimit(kind)).toBe(SPECS_MAX_DOCUMENT_BYTES)
  })
})
