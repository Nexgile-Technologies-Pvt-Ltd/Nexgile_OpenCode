/** docs/cloud/company-map-run.md (PRV-5, #2480) is for who runs the map: each of its jobs, switches and links is one that is there, and no job is left out. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { FLAG_KEYS } from '../../packages/platform-client/src/index.ts'

const ROOT = join(import.meta.dir, '../..')
const GUIDE = join(ROOT, 'docs/cloud/company-map-run.md')
const CODE = join(ROOT, 'apps/platform-api/src/company-map')
const guide = readFileSync(GUIDE, 'utf8')
const named = (pattern: RegExp, text = guide): string[] => [...new Set([...text.matchAll(pattern)].map(([, one]) => one!))].sort()

describe('the guide for who runs the map', () => {
  test('names each job of the map, and no other', () => {
    const code = readdirSync(CODE, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !file.includes('__tests__')).map((file) => readFileSync(join(CODE, file), 'utf8')).join('\n')
    const jobs = named(/_JOB = '((?:company_map|company_sources)\.[a-z_]+)'/g, code)
    expect(jobs.length).toBeGreaterThan(10)
    expect(named(/`((?:company_map|company_sources)\.[a-z_]+)`/g)).toEqual(jobs)
  })

  test('names switches that are there, and turns on what the map waits for before the map', () => {
    const switches = named(/`(cloud\.[a-z_]+)`/g)
    expect(switches.filter((name) => !(FLAG_KEYS as readonly string[]).includes(name))).toEqual([])
    expect(switches).toContain('cloud.company_map')
  })

  test('each link leads to a page that is there', () => {
    const files = named(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)
    expect(files.length).toBeGreaterThan(5)
    expect(files.filter((file) => !existsSync(join(dirname(GUIDE), file)))).toEqual([])
  })
})
