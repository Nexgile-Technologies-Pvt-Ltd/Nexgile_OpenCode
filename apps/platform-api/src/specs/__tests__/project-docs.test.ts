/**
 * SPC-08 step 2 without a database: the list summary of a product or steering document (its front matter as the
 * desktop reads it, never its text, and cheap whatever the text holds), and the contract's lists kept equal to the
 * spec model's and the editor's.
 */
import { describe, expect, test } from 'bun:test'
import { DESIGN_SCOPES, PROJECT_DOC_DEVICE_NAME, PROJECT_DOC_KINDS, PROJECT_DOC_NAME_PATTERN, ProjectDocumentSummary, STARTER_PROJECT_DOC_NAMES, STEERING_INCLUSIONS } from '@nexgile/platform-client'
import { frontMatterChanges, type FrontMatterChangedField } from '@nexgile/spec-editor/front-matter'
import * as model from '@nexgile/spec-model/project-docs'
import { DEVICE_NAME_PATTERN } from '@nexgile/spec-model/spec-names'
import { STEERING_INCLUSION_MODES } from '@nexgile/spec-model/steering/types'
import { FRONT_MATTER_FIELDS } from '../../audit/catalogue.ts'
import { projectDocSummary, type ProjectDocRow } from '../project-docs.ts'

const at = new Date('2026-12-02T10:00:00.000Z')

function row(markdown: string, over: Partial<ProjectDocRow> = {}): ProjectDocRow {
  return {
    id: '01a2273d-97a2-7000-9e62-0000000000d1',
    orgId: '01a2273d-97a2-7000-9e62-0000000000d0',
    projectId: '01a2273d-97a2-7000-9e62-0000000000d2',
    specId: null,
    kind: 'steering',
    name: 'tech',
    formerNames: [],
    title: 'Technology',
    markdown,
    markdownSha256: '0'.repeat(64),
    sizeBytes: Buffer.byteLength(markdown),
    revision: 3,
    lock: 'none',
    deletedAt: null,
    designScope: null,
    designCategoryId: null,
    designFeatureId: null,
    exportPath: null,
    repositoryId: null,
    skillSource: null,
    skillSourceVersion: null,
    skillKeptVersion: null,
    createdAt: at,
    updatedAt: at,
    retiredAt: null,
    formerNames: [],
    ...over,
  }
}

describe('the list summary', () => {
  test('a starter document: its inclusion, the characters a chat gets, and no text', () => {
    const tech = model.starterProjectDoc('tech')!
    const s = projectDocSummary(row(tech.markdown))
    expect(ProjectDocumentSummary.safeParse(s).success).toBe(true)
    expect(s.frontMatter).toEqual({ inclusion: 'always', fileMatchPattern: null, description: null, name: null, complex: false })
    const body = tech.markdown.slice(tech.markdown.indexOf('---\n', 4) + 4)
    expect(s.promptChars).toBe(model.steeringPromptChars(body))
    expect(s.promptChars).toBeGreaterThan(0)
    expect(JSON.stringify(s)).not.toContain('Stack')
    expect({ revision: s.revision, sizeBytes: s.sizeBytes, createdAt: s.createdAt }).toEqual({ revision: 3, sizeBytes: Buffer.byteLength(tech.markdown), createdAt: at.toISOString() })
  })

  test('every field the desktop reads: fileMatch patterns, a description and a #name', () => {
    const md = '---\ninclusion: fileMatch\nfileMatchPattern: ["src/**/*.ts", "test/**"]\ndescription: API rules\nname: api\nowner: team\n---\n\n# API\n'
    expect(projectDocSummary(row(md)).frontMatter).toEqual({ inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts', 'test/**'], description: 'API rules', name: 'api', complex: false })
  })

  test('no front matter reads as always, and the whole text counts', () => {
    const s = projectDocSummary(row('\n\n# Notes\n\nText.\n\n'))
    expect(s.frontMatter.inclusion).toBe('always')
    expect(s.promptChars).toBe('# Notes\n\nText.'.length)
  })

  test('front matter over 16 KB is not parsed: complex, the inclusion line still read, and the body still counted', () => {
    const big = `---\ninclusion: manual\nnote: "${'x'.repeat(17 * 1024)}"\n---\n\n# Big\n`
    const started = performance.now()
    const s = projectDocSummary(row(big))
    expect(performance.now() - started).toBeLessThan(200)
    expect(s.frontMatter).toEqual({ inclusion: 'manual', fileMatchPattern: null, description: null, name: null, complex: true })
    expect(s.promptChars).toBe('# Big'.length)
    // no inclusion line: always, as the desktop reads it
    expect(projectDocSummary(row(`---\nnote: "${'y'.repeat(17 * 1024)}"\n---\n# B\n`)).frontMatter.inclusion).toBe('always')
  })

  test('an alias chain is complex and answers at once', () => {
    const levels = ['a: &a ["x","x","x","x","x","x","x","x","x"]']
    for (let i = 1; i < 9; i++) levels.push(`${String.fromCharCode(97 + i)}: &${String.fromCharCode(97 + i)} [${Array(9).fill(`*${String.fromCharCode(96 + i)}`).join(',')}]`)
    const md = `---\ninclusion: auto\ndescription: bomb\n${levels.join('\n')}\n---\n# Bomb\n`
    const started = performance.now()
    const s = projectDocSummary(row(md))
    expect(performance.now() - started).toBeLessThan(1000)
    expect(s.frontMatter.complex).toBe(true)
  })

  test('a product document keeps its kind; a missing name answers empty', () => {
    const s = projectDocSummary(row(model.starterProjectDoc('measures')!.markdown, { kind: 'product', name: null }))
    expect({ kind: s.kind, name: s.name, inclusion: s.frontMatter.inclusion }).toEqual({ kind: 'product', name: '', inclusion: 'manual' })
  })
})

describe('one list everywhere', () => {
  test('the name rule, the kinds, the inclusions and the starter names equal the spec model', () => {
    expect(PROJECT_DOC_NAME_PATTERN.source).toBe(model.PROJECT_DOC_NAME_PATTERN.source)
    expect(PROJECT_DOC_DEVICE_NAME.source).toBe(DEVICE_NAME_PATTERN.source)
    expect([model.projectDocNameOf('Aux'), model.projectDocNameOf('Auxiliary')]).toEqual(['aux-1', 'auxiliary'])
    expect([...PROJECT_DOC_KINDS]).toEqual([...model.PROJECT_DOC_KINDS])
    expect([...DESIGN_SCOPES]).toEqual([...model.DESIGN_SCOPES])
    expect([...STEERING_INCLUSIONS]).toEqual([...STEERING_INCLUSION_MODES])
    expect<string[]>([...STARTER_PROJECT_DOC_NAMES]).toEqual(model.STARTER_PROJECT_DOCS.map((d) => d.name))
  })

  test('the audit catalogue names every front matter field the editor reports', () => {
    const editorFields: FrontMatterChangedField[] = ['inclusion', 'fileMatchPattern', 'description', 'name', 'other']
    expect([...FRONT_MATTER_FIELDS]).toEqual(editorFields)
    expect(frontMatterChanges('inclusion: always', 'inclusion: fileMatch\nfileMatchPattern: a\ndescription: d\nname: n\nx: 1')).toEqual(editorFields)
  })
})
