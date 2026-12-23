/**
 * SAG-07 M2: code search for platform features, the parts that need no database (the hits a runner answer gives, how
 * several repositories' hits are merged, what a disabled search does). The integration test runs the rest.
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import type { CodeIndexEnv } from '../env.ts'
import { mergeSnippets, searchCode, searchCodeAcross, snippetsOf, type CodeSnippet } from '../search.ts'

const hit = (path: string, text: string, startLine = 1, endLine = startLine + 2) => ({ path, startLine, endLine, text, score: 1, kind: 'chunk' })

function env(enabled: boolean): { env: CodeIndexEnv; lines: string[]; registry: MetricsRegistry } {
  const registry = new MetricsRegistry()
  const log = createCapturingLogger()
  return {
    registry,
    lines: log.lines,
    env: {
      db: {
        withOrg: () => {
          throw new Error('the database was used')
        },
      } as unknown as Db,
      logger: log.logger,
      metrics: {
        refreshJobs: registry.counter('code_index_refresh_jobs_total', 'Test.', ['result']),
        searches: registry.counter('code_index_search_total', 'Test.', ['result']),
        searchSeconds: registry.histogram('code_index_search_seconds', 'Test.', [], [0.1, 1]),
      },
      enabled: () => enabled,
      runnerCalls: {
        callRunner: async () => {
          throw new Error('the runner was called')
        },
      },
      now: () => Date.now(),
    },
  }
}

describe('snippetsOf', () => {
  test('keeps well-formed hits with the repository, masks secrets again and drops the rest', () => {
    const answer = {
      hits: [
        hit('src/a.ts', 'const a = 1'),
        hit('src/key.ts', 'const key = "sk-ant-' + 'A'.repeat(40) + '"'),
        { ...hit('src/bad-lines.ts', 'x'), startLine: 0 },
        { ...hit('src/bad-order.ts', 'x'), startLine: 5, endLine: 4 },
        { ...hit('', 'x') },
        { ...hit('p'.repeat(1025), 'x') },
        { path: 'src/no-text.ts', startLine: 1, endLine: 2 },
        null,
        'src/string.ts',
      ],
    }
    const out = snippetsOf('acme/app', answer as never)
    expect(out.map((s) => s.path)).toEqual(['src/a.ts', 'src/key.ts'])
    expect(out[0]).toEqual({ repository: 'acme/app', path: 'src/a.ts', startLine: 1, endLine: 3, text: 'const a = 1' })
    expect(out[1]!.text).not.toContain('A'.repeat(40))
    expect(out[1]!.text).toContain('sk-ant-')
  })

  test("names the other half of a package (CIX-4) or of a page (CIX-2), and drops what is no such place", () => {
    const answer = {
      hits: [
        { ...hit('hr/pay.pks', 'x'), related: [{ name: 'pay', half: 'body', path: 'hr/pay.pkb', line: 1 }] },
        { ...hit('hr/pay.pkb', 'x'), related: [{ name: 'pay', half: 'spec', path: 'hr/pay.pks', line: 3 }, { half: 'body', path: '', line: 1 }, { half: 'other', path: 'a', line: 1 }, { half: 'spec', path: 'late', line: 1 }] },
        { ...hit('web/a.aspx', 'x'), related: [{ name: 'a.aspx', half: 'code', path: 'web/a.aspx.vb', line: 16 }] },
        { ...hit('web/a.aspx.vb', 'x'), related: [{ name: 'a.aspx.vb', half: 'page', path: 'web/a.aspx', line: 9 }, { half: 'constructor', path: 'a', line: 1 }, { half: 7, path: 'a', line: 1 }] },
        { ...hit('hr/a.pks', 'x'), related: [null, 'x', { half: 'body', path: 'p'.repeat(1025), line: 1 }] },
        { ...hit('hr/b.pks', 'x'), related: { half: 'body' } },
      ],
    }
    expect(snippetsOf('acme/app', answer as never).map((s) => s.related)).toEqual([
      ['body hr/pay.pkb:1'], ['specification hr/pay.pks:3'], ['code file web/a.aspx.vb:16'], ['page web/a.aspx:9'], undefined, undefined,
    ])
  })

  test("names the file's character set (CIX-9), and drops what is no such name", () => {
    const names = ['Windows-1252', 'Shift JIS', 'IBM-273 (EBCDIC)', undefined, '', '"> x', 'x'.repeat(41), 'a\nb', 7, null]
    const out = snippetsOf('acme/app', { hits: names.map((charset) => ({ ...hit('a.vb', 'Größe'), charset })) } as never)
    expect(out.map((s) => s.charset)).toEqual(['Windows-1252', 'Shift JIS', 'IBM-273 (EBCDIC)', ...names.slice(3).map(() => undefined)])
    expect(out[3]).not.toHaveProperty('charset')
  })

  test('an answer without hits gives none', () => {
    expect(snippetsOf('acme/app', null)).toEqual([])
    expect(snippetsOf('acme/app', {})).toEqual([])
    expect(snippetsOf('acme/app', { hits: 'nope' } as never)).toEqual([])
  })
})

describe('mergeSnippets', () => {
  const s = (repository: string, i: number, chars = 10): CodeSnippet => ({ repository, path: `f${i}.ts`, startLine: 1, endLine: 2, text: 'x'.repeat(chars) })

  test('takes the repositories in turn, best hit first', () => {
    const a = [s('a', 1), s('a', 2), s('a', 3)]
    const b = [s('b', 1)]
    const c = [s('c', 1), s('c', 2)]
    expect(mergeSnippets([a, b, c], 5, 10_000).map((x) => `${x.repository}${x.path}`)).toEqual(['af1.ts', 'bf1.ts', 'cf1.ts', 'af2.ts', 'cf2.ts'])
  })

  test('stops at maxHits and leaves out a hit that would pass maxChars, while a shorter one still fits', () => {
    expect(mergeSnippets([[s('a', 1), s('a', 2), s('a', 3)]], 2, 10_000)).toHaveLength(2)
    const out = mergeSnippets([[s('a', 1, 4000), s('a', 2, 3000), s('a', 3, 1500)]], 5, 6000)
    expect(out.map((x) => x.path)).toEqual(['f1.ts', 'f3.ts'])
    expect(out.reduce((n, x) => n + x.text.length, 0)).toBeLessThanOrEqual(6000)
  })

  test('no lists, or empty ones, give nothing', () => {
    expect(mergeSnippets([], 5, 6000)).toEqual([])
    expect(mergeSnippets([[], []], 5, 6000)).toEqual([])
  })
})

describe('searchCode without an index to use', () => {
  test('with specs.code_index off it answers null without reading the database or calling the runner, and counts disabled', async () => {
    const e = env(false)
    const input = { orgId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e6f', workspaceId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', repository: 'acme/app', query: 'session timeout' }
    expect(await searchCode(e.env, input)).toBeNull()
    expect(await searchCodeAcross(e.env, { ...input, repositories: ['acme/app', 'acme/api'], maxHits: 5, maxChars: 6000 })).toBeNull()
    const text = e.registry.render()
    expect(text).toContain('code_index_search_total{result="disabled"} 3')
    expect(text).toContain('code_index_search_seconds_count 3')
    // logged without the query
    expect(e.lines.join('\n')).not.toContain('session timeout')
  })

  test('an empty query answers no hits without asking anything', async () => {
    const e = env(true)
    expect(await searchCode(e.env, { orgId: 'o', workspaceId: 'w', repository: 'acme/app', query: '   ' })).toEqual([])
    expect(e.registry.render()).toContain('code_index_search_total{result="empty"} 1')
  })
})
