/**
 * SPC-08: the checks routes answer what `runSpecChecks` returns, so the route schema of `@nexgile/platform-client`
 * (which may import only zod) and the checks of `@nexgile/spec-model` must agree: the same sources, and every result
 * over SPC-15's corpus fits the response schema, as the checks routes answer it; and so does the traceability
 * route's answer (`traceAnswer`), with its caps.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_TRACE_CRITERIA, MAX_TRACE_TASKS_PER_CRITERION, SPEC_CHECK_SOURCES as ROUTE_SOURCES, SPECS_CHECKS_ROUTES, SpecChecksResult, SpecTraceabilityResult, TRACE_TASK_TITLE_MAX } from '@nexgile/platform-client'
import { SPEC_CHECK_SOURCES, runSpecChecks, type SpecCheckDocumentKind, type SpecCheckFile } from '@nexgile/spec-model/checks'
import { traceAnswer } from '../handlers.ts'

const CORPUS = join(import.meta.dir, '../../../../../../packages/spec-editor/src/__fixtures__/corpus')
const KINDS: Record<string, SpecCheckDocumentKind> = {
  'requirements.md': 'requirements',
  'bugfix.md': 'bugfix',
  'design.md': 'design',
  'tasks.md': 'tasks',
  'product.md': 'product',
  'steering.md': 'steering',
}

function corpusSpecs(): Array<{ name: string; files: SpecCheckFile[] }> {
  const specs: Array<{ name: string; files: SpecCheckFile[] }> = []
  for (const folder of readdirSync(CORPUS).sort()) {
    const dir = join(CORPUS, folder)
    if (!statSync(dir).isDirectory()) continue
    const files = readdirSync(dir)
      .filter((file) => KINDS[file])
      .map((file) => ({ kind: KINDS[file]!, markdown: readFileSync(join(dir, file), 'utf8') }))
    if (files.length) specs.push({ name: folder, files })
  }
  return specs
}

describe('the checks routes and the checks agree', () => {
  test('the same sources', () => {
    expect([...ROUTE_SOURCES]).toEqual([...SPEC_CHECK_SOURCES])
  })

  test('three GET routes of a session in an organisation', () => {
    expect(Object.values(SPECS_CHECKS_ROUTES).map((r) => `${r.method} ${r.path} ${r.auth} ${r.scope}`)).toEqual([
      'GET /api/v1/orgs/:orgId/specs/:specId/checks session org',
      'GET /api/v1/orgs/:orgId/documents/:documentId/checks session org',
      'GET /api/v1/orgs/:orgId/specs/:specId/traceability session org',
    ])
  })

  test("every corpus spec's result fits the response schema", () => {
    const specs = corpusSpecs()
    expect(specs.length).toBeGreaterThan(20)
    let findings = 0
    for (const spec of specs) {
      // a credential on the first line of every document, so the secret findings are in the shape too
      const result = runSpecChecks(spec.files, { secrets: () => [{ line: 1, rule: 'generic-api-key', label: 'API key' }] })
      expect(result.findings.filter((f) => f.source === 'secret')).toHaveLength(spec.files.length)
      findings += result.findings.length
      const answer = { documents: [], ...result }
      delete (answer as { placeholders?: unknown }).placeholders
      delete (answer as { frontMatter?: unknown }).frontMatter
      delete (answer as { traceability?: unknown }).traceability
      const parsed = SpecChecksResult.safeParse(answer)
      expect({ spec: spec.name, ok: parsed.success, issues: parsed.success ? [] : parsed.error.issues.slice(0, 3) }).toEqual({ spec: spec.name, ok: true, issues: [] })
      const trace = SpecTraceabilityResult.safeParse(traceAnswer([], result))
      expect({ spec: spec.name, ok: trace.success, issues: trace.success ? [] : trace.error.issues.slice(0, 3) }).toEqual({ spec: spec.name, ok: true, issues: [] })
    }
    expect(findings).toBeGreaterThan(50)
  })

  test('the traceability answer is capped: criteria, tasks under one, and long titles', () => {
    const many = Array.from({ length: MAX_TRACE_CRITERIA + 5 }, (_, i) => ({
      id: `1.${i + 1}`,
      file: 'requirements' as const,
      line: i + 10,
      tasks: i === 0 ? Array.from({ length: MAX_TRACE_TASKS_PER_CRITERION + 3 }, (_, k) => ({ id: `${k + 1}`, title: 'x'.repeat(5000), state: 'pending' as const, line: k + 1 })) : [],
    }))
    const answer = traceAnswer([], { traceability: { criteria: many, covered: 1, tasks: MAX_TRACE_TASKS_PER_CRITERION + 3 } })
    expect(SpecTraceabilityResult.safeParse(answer).success).toBe(true)
    expect({ listed: answer.criteria.length, omitted: answer.omitted, total: answer.total, covered: answer.covered }).toEqual({ listed: MAX_TRACE_CRITERIA, omitted: 5, total: MAX_TRACE_CRITERIA + 5, covered: 1 })
    expect({ tasks: answer.criteria[0]!.tasks.length, omittedTasks: answer.criteria[0]!.omittedTasks, title: answer.criteria[0]!.tasks[0]!.title.length }).toEqual({ tasks: MAX_TRACE_TASKS_PER_CRITERION, omittedTasks: 3, title: TRACE_TASK_TITLE_MAX })
    // a spec without requirements.md or bugfix.md
    expect(traceAnswer([], { traceability: null })).toEqual({ documents: [], hasCriteria: false, total: 0, covered: 0, tasks: 0, criteria: [], omitted: 0 })
  })
})
