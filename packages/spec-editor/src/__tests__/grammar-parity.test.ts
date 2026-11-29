/**
 * The codec against the repository's readers: both `tasks.md` readers (the grammar's `parseTasks`
 * and the Conductor's `parseTasksMd`), `parseRequirements`, `parseBugfix`, `parseDesign`, `lintSpec`
 * and `parseSteeringContent`, before and after round trips, canonical rewrites and scripted edits.
 * No services: everything runs in the test process.
 */

import { describe, expect, it } from 'bun:test'
import { parseTasksMd } from '@nexgile/spec-model'
import { lintSpec, parseBugfix, parseDesign, parseRequirements, parseSpec, parseTasks } from '@nexgile/spec-model/grammar'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { N } from '../nodes.ts'
import { insertTask, readSpecTasks, removeTask, setTaskState, type SpecTaskNode } from '../tasks.ts'
import { changedLines, corpusFile, corpusFiles, editMarkdown, stripSources } from './corpus.ts'

const files = corpusFiles()

const STATE_NAME: Record<string, string> = { ' ': 'pending', '-': 'in_progress', x: 'done', X: 'done' }

/** Whether the grammar reads the file as a task plan: no error, and every task line `parseTasksMd` reads is one of its tasks. */
function grammarValid(markdown: string): boolean {
  const parsed = parseTasks(markdown)
  return !parsed.diagnostics.some((d) => d.severity === 'error') && parsed.tasks.length === parseTasksMd(markdown).tasks.length
}

function normalKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, ' ')
}

function tasksOf(markdown: string, kind: SpecDocumentKind): SpecTaskNode[] {
  return readSpecTasks(parseSpecMarkdown(markdown, kind).doc)
}

function withoutLine(id: string): string {
  return id.replace(/^t\d+$/, 't').replace(/@\d+$/, '@')
}

/** What the readers make of a document, without its line numbers and text (which a canonical rewrite may respell). */
function readersOf(markdown: string, kind: SpecDocumentKind): unknown {
  const codes = (diagnostics: readonly { code: string }[]) => diagnostics.map((d) => d.code).sort()
  const tasks = parseTasks(markdown)
  const out: Record<string, unknown> = {
    tasks: tasks.tasks.map((t) => ({ id: t.id, state: t.state, optional: t.optional, parentId: t.parentId, requirements: t.requirements, depends: t.depends, files: t.files, verify: t.verify, mode: t.mode, branch: t.branch, meta: Object.keys(t.meta) })),
    tasksDiagnostics: codes(tasks.diagnostics),
    // Generated ids name lines, which a canonical rewrite may move (`2@8` becomes `2@7`): compared without the line.
    tasksMd: parseTasksMd(markdown).tasks.map((t) => ({ id: withoutLine(t.id), status: t.status, optional: t.optional, parentId: t.parentId && withoutLine(t.parentId), requirements: t.requirements, dependsOn: t.dependsOn, files: t.files })),
  }
  if (kind === 'requirements') {
    const parsed = parseRequirements(markdown)
    out.requirements = { ids: parsed.requirements.map((r) => r.id), criteria: parsed.criteria.map((c) => c.id), diagnostics: codes(parsed.diagnostics) }
    out.lint = codes(lintSpec(parseSpec('s', { requirements: markdown })))
  }
  if (kind === 'bugfix') {
    const parsed = parseBugfix(markdown)
    out.bugfix = { criteria: parsed.criteria.map((c) => c.id), diagnostics: codes(parsed.diagnostics) }
    out.lint = codes(lintSpec(parseSpec('s', { bugfix: markdown })))
  }
  if (kind === 'design' || kind === 'system_design') {
    const parsed = parseDesign(markdown)
    out.design = { headings: parsed.headings.map((h) => h.level), properties: parsed.properties.map((p) => p.id), diagnostics: codes(parsed.diagnostics) }
  }
  if (kind === 'tasks') out.lint = codes(lintSpec(parseSpec('s', { tasks: markdown })))
  if (kind === 'steering' || kind === 'product') {
    const steering = parseSteeringContent(markdown)
    out.steering = { name: steering.name, inclusion: steering.inclusion, fileMatchPattern: steering.fileMatchPattern, description: steering.description, warning: steering.warning !== undefined }
  }
  return out
}

describe('readSpecTasks against both tasks.md readers, for every corpus file', () => {
  const withTasks = files.filter((file) => parseTasksMd(file.markdown).tasks.length > 0 || tasksOf(file.markdown, file.kind).length > 0)
  const valid = withTasks.filter((file) => grammarValid(file.markdown))

  it('covers the task files of the corpus (grammar-valid and not)', () => {
    expect(withTasks.length).toBeGreaterThanOrEqual(45)
    expect(valid.length).toBeGreaterThanOrEqual(35)
    expect(withTasks.length - valid.length).toBeGreaterThanOrEqual(8)
  })

  for (const file of valid) {
    it(`${file.name}: the grammar's ids, states, optional flags, parents, requirement ids, dependencies, titles, details, meta and lines`, () => {
      const ours = tasksOf(file.markdown, file.kind)
      const grammar = parseTasks(file.markdown).tasks
      expect(ours.map((t) => t.id)).toEqual(grammar.map((t) => t.id))
      ours.forEach((task, k) => {
        const g = grammar[k]!
        expect(STATE_NAME[task.state]).toBe(g.state)
        expect(task.optional).toBe(g.optional)
        expect(task.parentId).toBe(g.parentId ?? null)
        expect(task.children).toEqual(g.children)
        expect(task.requirements).toEqual(g.requirements)
        expect(task.depends).toEqual(g.depends)
        expect(task.title).toBe(g.title)
        expect(task.details).toEqual(g.details)
        expect(task.line).toBe(g.line)
        const meta: Record<string, string[]> = {}
        for (const line of g.metaLines) (meta[normalKey(line.key)] ??= []).push(line.value)
        expect(task.meta).toEqual(meta)
      })
    })
  }

  for (const file of withTasks.filter((f) => !valid.includes(f))) {
    it(`${file.name}: parseTasksMd's ids, states and optional flags (the grammar does not read it as a plan)`, () => {
      const ours = tasksOf(file.markdown, file.kind)
      const md = parseTasksMd(file.markdown).tasks
      expect(ours.map((t) => t.id)).toEqual(md.map((t) => t.id))
      const status: Record<string, string> = { ' ': 'not_started', '~': 'queued', '-': 'in_progress', x: 'done', X: 'done' }
      expect(ours.map((t) => status[t.state])).toEqual(md.map((t) => t.status))
      expect(ours.map((t) => t.optional)).toEqual(md.map((t) => t.optional))
      expect(ours.map((t) => t.line)).toEqual(md.map((t) => t.line + 1))
    })
  }
})

describe('the readers see the same documents after a round trip and after a canonical rewrite', () => {
  for (const file of files) {
    it(file.name, () => {
      const before = readersOf(file.markdown, file.kind)
      expect(readersOf(roundTrip(file.markdown, file.kind), file.kind)).toEqual(before)
      const { doc, meta } = parseSpecMarkdown(file.markdown, file.kind)
      const canonical = serializeSpecDoc(stripSources(doc), meta)
      expect(readersOf(canonical, file.kind)).toEqual(before)
    })
  }
})

describe('scripted edits keep every line they do not touch, and the readers see the edit', () => {
  const PLAN = corpusFile('measured-tasks-md-plan-depends/tasks.md').markdown

  function diagnostics(markdown: string): string[] {
    return parseTasks(markdown).diagnostics.map((d) => d.code).sort()
  }

  it('change one task title', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => {
      const task = readSpecTasks(tr.doc).find((t) => t.id === '2.1')!
      tr.insertText('Create the Account model', task.pos + 1, task.pos + 1 + 'Create the User model'.length)
    })
    expect(changedLines(PLAN, out.markdown)).toEqual({ removed: ['  - [x] 2.1 Create the User model\n'], added: ['  - [x] 2.1 Create the Account model\n'] })
    expect(parseTasks(out.markdown).tasks.find((t) => t.id === '2.1')).toMatchObject({ title: 'Create the Account model', state: 'done', parentId: '2', requirements: ['1.2'] })
    expect(parseTasksMd(out.markdown).byId.get('2.1')).toMatchObject({ title: 'Create the Account model', status: 'done', parentId: '2', requirements: ['1.2'] })
    expect(diagnostics(out.markdown)).toEqual(diagnostics(PLAN))
  })

  it('tick one task', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => setTaskState(tr, '1', 'x'))
    expect(changedLines(PLAN, out.markdown)).toEqual({ removed: ['- [ ] 1. Set up the project structure\n'], added: ['- [x] 1. Set up the project structure\n'] })
    expect(parseTasks(out.markdown).tasks.find((t) => t.id === '1')!.state).toBe('done')
    expect(parseTasksMd(out.markdown).byId.get('1')!.status).toBe('done')
    expect(diagnostics(out.markdown)).toEqual(diagnostics(PLAN))
  })

  it('add a task under 2', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => insertTask(tr, { parentId: '2', title: 'Add the Order model', meta: { Requirements: '1.3', Depends: '2.1' } }))
    expect(out.result).toBe('2.3')
    const changed = changedLines(PLAN, out.markdown)
    expect(changed.removed).toEqual([])
    expect(changed.added.sort()).toEqual(['  - [ ] 2.3 Add the Order model\n', '    - _Depends: 2.1_\n', '    - _Requirements: 1.3_\n'].sort())
    expect(parseTasks(out.markdown).tasks.find((t) => t.id === '2.3')).toMatchObject({ parentId: '2', requirements: ['1.3'], depends: ['2.1'], state: 'pending' })
    expect(parseTasksMd(out.markdown).byId.get('2.3')).toMatchObject({ parentId: '2', requirements: ['1.3'], dependsOn: ['2.1'] })
    expect(parseTasks(out.markdown).tasks.find((t) => t.id === '2')!.children).toEqual(['2.1', '2.2', '2.3'])
    expect(diagnostics(out.markdown)).toEqual(diagnostics(PLAN))
  })

  it('delete task 3', () => {
    const out = editMarkdown(PLAN, 'tasks', (tr) => removeTask(tr, '3'))
    expect(changedLines(PLAN, out.markdown)).toEqual({ removed: ['- [-] 3. Wire the API\n'], added: [] })
    expect(parseTasks(out.markdown).tasks.map((t) => t.id)).toEqual(['1', '2', '2.1', '2.2'])
    expect(parseTasksMd(out.markdown).tasks.map((t) => t.id)).toEqual(['1', '2', '2.1', '2.2', '4'])
  })

  const REQUIREMENTS = corpusFile('spec-parse-test-requirements/requirements.md').markdown

  it('edit criterion 1.2', () => {
    const before = parseRequirements(REQUIREMENTS)
    const target = before.criteria.find((c) => c.id === '1.2')!
    const out = editMarkdown(REQUIREMENTS, 'requirements', (tr) => {
      // The second item of the first criteria list: append to its paragraph.
      let done = false
      tr.doc.forEach((block, offset) => {
        if (done || block.type.name !== N.orderedList) return
        const item = block.child(1)
        const paragraph = item.child(0)
        const at = offset + 1 + block.child(0).nodeSize + 1 + 1 + paragraph.content.size
        tr.insertText(' within 2 seconds', at)
        done = true
      })
    })
    const after = parseRequirements(out.markdown)
    expect(after.criteria.map((c) => c.id)).toEqual(before.criteria.map((c) => c.id))
    expect(after.criteria.find((c) => c.id === '1.2')!.text).toBe(`${target.text} within 2 seconds`)
    const changed = changedLines(REQUIREMENTS, out.markdown)
    expect(changed.removed.length).toBe(1)
    expect(changed.added.length).toBe(1)
    expect(after.diagnostics.map((d) => d.code).sort()).toEqual(before.diagnostics.map((d) => d.code).sort())
    expect(lintSpec(parseSpec('s', { requirements: out.markdown })).map((d) => d.code).sort()).toEqual(lintSpec(parseSpec('s', { requirements: REQUIREMENTS })).map((d) => d.code).sort())
  })

  it('add a requirement', () => {
    const before = parseRequirements(REQUIREMENTS)
    const next = String(before.requirements.length + 1)
    const addition = `## Requirement ${next}: Export\n\n**User Story:** As a user, I want to export, so that I keep a copy.\n\n### Acceptance Criteria\n\n1. WHEN the user clicks Export THEN the system SHALL download the file\n2. WHEN the export fails THEN the system SHALL show the error\n`
    const blocks = parseSpecMarkdown(addition, 'requirements').doc.content!
    const out = editMarkdown(REQUIREMENTS, 'requirements', (tr) => {
      const schema = tr.doc.type.schema
      tr.insert(tr.doc.content.size, blocks.map((block) => schema.nodeFromJSON(stripSources(block))))
    })
    expect(out.markdown.startsWith(REQUIREMENTS)).toBe(true)
    const after = parseRequirements(out.markdown)
    expect(after.requirements.map((r) => r.id)).toEqual([...before.requirements.map((r) => r.id), next])
    expect(after.criteria.map((c) => c.id)).toEqual([...before.criteria.map((c) => c.id), `${next}.1`, `${next}.2`])
    expect(after.diagnostics.map((d) => d.code).sort()).toEqual(before.diagnostics.map((d) => d.code).sort())
    expect(lintSpec(parseSpec('s', { requirements: out.markdown })).map((d) => d.code).sort()).toEqual(lintSpec(parseSpec('s', { requirements: REQUIREMENTS })).map((d) => d.code).sort())
  })
})
