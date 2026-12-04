/** SPC-14's reindex script: its arguments and the state file a stopped run resumes from (the run itself is in search-index.integration.ts). */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseReindexArgs, readState, runSpecsSearchReindex } from '../specs-search-reindex.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('specs:search:reindex', () => {
  test('arguments: --project, --state and --restart; anything else is a usage error (exit 2)', async () => {
    expect(parseReindexArgs([])).toEqual({ projectId: null, statePath: null, restart: false })
    expect(parseReindexArgs(['--project', 'p1', '--state', '/x.json', '--restart'])).toEqual({ projectId: 'p1', statePath: '/x.json', restart: true })
    expect(parseReindexArgs(['--project'])).toBeNull()
    expect(parseReindexArgs(['--project', '--restart'])).toBeNull()
    expect(parseReindexArgs(['--all'])).toBeNull()
    const err: string[] = []
    expect(await runSpecsSearchReindex(['--nope'], {}, { out: () => {}, err: (l) => void err.push(l) })).toBe(2)
    expect(err.join('\n')).toContain('specs:search:reindex')
  })

  test('the state file is read only for its own scope and shape', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reindex-'))
    dirs.push(dir)
    const path = join(dir, 'state.json')
    expect(readState(path, null)).toBeNull()
    const cursor = { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', type: 'thread' as const, afterId: '01a2273d-97a2-7000-9e62-918f72541c91' }
    writeFileSync(path, JSON.stringify({ version: 1, projectId: null, cursor }))
    expect(readState(path, null)).toEqual(cursor)
    expect(readState(path, 'another-project')).toBeNull()
    writeFileSync(path, JSON.stringify({ version: 1, projectId: null, cursor: { ...cursor, type: 'spec' } }))
    expect(readState(path, null)).toBeNull()
    writeFileSync(path, '{not json')
    expect(readState(path, null)).toBeNull()
  })
})
