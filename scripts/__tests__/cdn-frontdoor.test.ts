/**
 * The Front Door rule set of infra/tofu/modules/cdn-static-site/azure (OPS-02 M2) answers like
 * `web:serve` (apps/web/scripts/serve-dist.ts), as the CloudFront Functions do on AWS
 * (cdn-functions.test.ts): the same paths are served, refused or answered with the fallback
 * document, with the same headers from `_headers.json`, and each path gets one edge lifetime.
 *
 * `tofu console` evaluates the folder's rules (local.rules) for each site; each case then runs
 * them the way Front Door's rules engine does, then the static website of an account that holds
 * exactly the build's files (a missing blob is a 404), and compares status, body and headers with
 * `answerStatic` on the same build folder.
 *
 * What the rules engine does, as Microsoft documents it (learn.microsoft.com/azure/frontdoor/
 * front-door-rules-engine, -actions and rules-match-conditions): the rules of a set run in order
 * and each one whose conditions all hold applies its actions; a request path is compared without
 * its leading slash, a request URL whole (scheme, host, path and query); a negated operator
 * (NotEqual, NotRegEx, ...) holds when no value matches; UrlDecode decodes the value first; a
 * URL rewrite with source pattern / sends the destination path to the origin; Overwrite sets a
 * response header, Delete removes it. Comparisons here are case sensitive, as the site's blob
 * names are.
 *
 * Needs OpenTofu at the version infra/tofu pins (skipped without it, like tofu-modules.test.ts;
 * NEXGILE_TOFU_TESTS=1 makes a missing tofu a failure).
 *
 *   NEXGILE_TOFU_TESTS=1 bun test scripts/__tests__/cdn-frontdoor.test.ts
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { headersForPath } from '../../apps/web/build/security-headers.ts'
import { answerStatic, loadSite } from '../../apps/web/scripts/serve-dist.ts'
import { SITES } from './fixtures/cdn-sites.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const FOLDER = join(ROOT, 'infra', 'tofu', 'modules', 'cdn-static-site', 'azure')
const PINNED = readFileSync(join(ROOT, 'infra', 'tofu', 'versions.tf'), 'utf-8').match(/required_version\s*=\s*"([^"]+)"/)?.[1]
const tofuVersion = (() => {
  const run = spawnSync('tofu', ['version', '-json'], { encoding: 'utf-8' })
  if (run.status !== 0) return null
  try {
    return (JSON.parse(run.stdout) as { terraform_version?: string }).terraform_version ?? null
  } catch {
    return null
  }
})()
const REQUIRED = process.env.NEXGILE_TOFU_TESTS === '1'
const RUN_TOFU = tofuVersion === PINNED
if (!RUN_TOFU) console.log(`[cdn-frontdoor] skipping: ${tofuVersion === null ? 'tofu is not installed' : `tofu ${tofuVersion} is installed, infra/tofu pins ${PINNED}`}`)

interface Condition {
  match: 'path' | 'url'
  operator: string
  values: string[]
  transforms: string[]
}
interface Rule {
  kind: string
  conditions: Condition[]
  rewrite: string | null
  caching: { behaviour: string; duration: string | null } | null
  set: Array<{ name: string; value: string }>
  delete: string[]
}

const HOSTS = { 'web-static': 'app.staging.example.com', 'web-frames': 'frames.staging.example-frames.com' } as const

/** Edge lifetimes CloudFront gives the same paths (its behaviors): a year under /assets/, an hour under /kit/, else none. */
const YEAR = '365.00:00:00'
const HOUR = '01:00:00'
const KEPT: Record<string, string> = {
  '/assets/app-1a2b.js': YEAR,
  '/assets/missing': YEAR,
  '/assets/app-1a2b.js.map': YEAR,
  '/assets/a%5Cb': YEAR,
  '/kit/': HOUR,
  '/kit/artifact-kit.js': HOUR,
  '/kit/kit.css': HOUR,
  '/kit/missing.js': HOUR,
  '/kit/a%00b': HOUR,
}

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-frontdoor-'))
  dirs.push(dir)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

/** The folder's rule set for one site, as `tofu console` evaluates it. */
function rulesOf(bucket: keyof typeof SITES, headersFile: string, dataDir: string): Rule[] {
  const env = { ...process.env, TF_DATA_DIR: dataDir, TF_IN_AUTOMATION: '1', TF_INPUT: '0' }
  const vars: Record<string, string> = {
    env: 'staging',
    tags: '{"nexgile:owner"="platform","nexgile:cost-center"="cloud"}',
    bucket,
    bucket_name: `nexgile-staging-${bucket}`,
    origin: '{host="nexgilestagingwsa1b2c.z13.web.core.windows.net"}',
    host_name: HOSTS[bucket],
    certificate_id: `/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/customDomains/${HOSTS[bucket].replaceAll('.', '-')}`,
    headers_file: headersFile,
    ...(bucket === 'web-static' ? { api_origin_url: 'https://platform-api.nexgile-staging.svc.cluster.local' } : { frames_only: 'true' }),
  }
  const args = Object.entries(vars).flatMap(([k, v]) => ['-var', `${k}=${v}`])
  const run = spawnSync('tofu', ['console', '-no-color', ...args], { cwd: FOLDER, encoding: 'utf-8', env, input: 'jsonencode(local.rules)\n' })
  expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
  return JSON.parse(JSON.parse(run.stdout.trim())) as Rule[]
}

function transformed(value: string, transforms: string[]): string {
  let out = value
  for (const t of transforms) {
    if (t === 'UrlDecode') {
      try {
        out = decodeURIComponent(out)
      } catch {
        // Front Door does not document a value that does not decode; it is compared as sent.
      }
    } else if (t === 'Lowercase') out = out.toLowerCase()
    else if (t === 'Uppercase') out = out.toUpperCase()
    else throw new Error(`transform ${t} is not modelled`)
  }
  return out
}

function holds(c: Condition, request: { path: string; url: string }): boolean {
  const input = transformed(c.match === 'path' ? request.path : request.url, c.transforms)
  const negated = c.operator.startsWith('Not')
  const op = negated ? c.operator.slice(3) : c.operator
  const any = (test: (v: string) => boolean) => c.values.some(test)
  const matched = (() => {
    switch (op) {
      case 'Any':
        return input.length > 0
      case 'Equal':
        return any(v => input === v)
      case 'BeginsWith':
        return any(v => input.startsWith(v))
      case 'EndsWith':
        return any(v => input.endsWith(v))
      case 'Contains':
        return any(v => input.includes(v))
      case 'RegEx':
        return any(v => new RegExp(v).test(input))
      default:
        throw new Error(`operator ${c.operator} is not modelled`)
    }
  })()
  return negated ? !matched : matched
}

describe.skipIf(!RUN_TOFU && !REQUIRED)('cdn-static-site/azure Front Door rules answer like web:serve', () => {
  it('runs when NEXGILE_TOFU_TESTS=1 is set', () => {
    if (REQUIRED) expect({ tofu: tofuVersion }).toEqual({ tofu: PINNED! })
  })

  const dataDir = mkdtempSync(join(tmpdir(), 'nexgile-frontdoor-tofu-'))
  dirs.push(dataDir)
  if (RUN_TOFU) {
    const init = spawnSync('tofu', ['init', '-backend=false', '-input=false', '-no-color'], {
      cwd: FOLDER,
      encoding: 'utf-8',
      env: { ...process.env, TF_DATA_DIR: dataDir, TF_IN_AUTOMATION: '1', TF_INPUT: '0' },
    })
    if (init.status !== 0) throw new Error(`tofu init: ${init.stderr}`)
  }

  for (const [bucket, s] of Object.entries(SITES) as Array<[keyof typeof SITES, (typeof SITES)[keyof typeof SITES]]>) {
    const tableJson = `${JSON.stringify(s.table, null, 2)}\n`
    const dir = build({ ...s.files, '_headers.json': tableJson })
    const site = loadSite(dir, s.fallback !== null)
    const rules = RUN_TOFU ? rulesOf(bucket, join(dir, '_headers.json'), dataDir) : []

    /** Front Door: the rules, then the site's static website, then the response actions. */
    function frontDoor(target: string) {
      const [path, query] = target.split('?') as [string, string | undefined]
      const request = { path: path.slice(1), url: `https://${HOSTS[bucket]}${path}${query === undefined ? '' : `?${query}`}` }
      let forwarded = path
      const caching: Array<{ behaviour: string; duration: string | null }> = []
      const set = new Map<string, { value: string; rule: string }>()
      const deleted: string[] = []
      for (const rule of rules) {
        if (!rule.conditions.every(c => holds(c, request))) continue
        if (rule.rewrite !== null) forwarded = rule.rewrite
        if (rule.caching !== null) caching.push(rule.caching)
        for (const h of rule.set) {
          // Classes never overlap, so no header is set by two rules.
          expect({ path: target, header: h.name, firstSetBy: set.get(h.name.toLowerCase())?.rule }).toEqual({ path: target, header: h.name, firstSetBy: undefined })
          set.set(h.name.toLowerCase(), { value: h.value, rule: rule.kind })
        }
        deleted.push(...rule.delete.map(n => n.toLowerCase()))
      }
      // The static website: the blob the decoded path names; a folder's index.html.
      let key: string
      try {
        key = decodeURIComponent(forwarded.slice(1))
      } catch {
        return { status: 400, body: null, headers: {}, caching }
      }
      if (key === '' || key.endsWith('/')) key = `${key}index.html`
      const body = key in s.files ? s.files[key]! : null
      // The site's answer, with a cookie a misconfigured blob could carry.
      const headers: Record<string, string> = { 'set-cookie': 'x=1' }
      for (const [name, h] of set) headers[name] = h.value
      for (const name of deleted) delete headers[name]
      return { status: body === null ? 404 : 200, body, headers, caching }
    }

    // Beyond the AWS cases: queries, a trailing slash, an empty segment, a dot inside a segment, a
    // NUL, a backslash under /assets/, and case (blob names are case sensitive).
    const more = {
      'web-static': ['/?utm=1', '/assets/app-1a2b.js?v=2', '/o/acme/agents/', '/o//acme', '/o/acme.v2/x', '/a%00b', '/assets/a%5Cb', '/ASSETS/app-1a2b.js', '/a/.hidden/x', '/o/%zz'],
      'web-frames': ['/', '/kit/', '/a%5Cb', '/kit/a%00b', '/.well-known/security.txt', '/frame.html%'],
    }[bucket]
    const paths = [...s.paths, ...more]
    for (const target of paths) {
      it(`${bucket} ${target}`, async () => {
        const got = frontDoor(target)
        const path = target.split('?')[0]!
        // One lifetime for every path: the class's.
        expect({ path: target, rules: got.caching.length }).toEqual({ path: target, rules: 1 })
        const kept = KEPT[path]
        expect({ path: target, caching: got.caching[0] }).toEqual({ path: target, caching: kept === undefined ? { behaviour: 'Disabled', duration: null } : { behaviour: 'OverrideAlways', duration: kept } })

        if (bucket === 'web-static' && path === '/.well-known/security.txt') {
          // As on AWS: web:serve refuses every dot path, while the app host serves RFC 9116's file
          // from its site (the contract's exception to /.well-known/*, launch check G06).
          expect(answerStatic(site, new Request(`http://127.0.0.1${target}`)).status).toBe(404)
          expect(got.status).toBe(200)
          expect(got.body).toBe(s.files['.well-known/security.txt']!)
          return
        }
        if (bucket === 'web-frames' && path === '/') {
          // As on AWS: the frames host's / is frame.html (CloudFront's root document); web:serve
          // serves the frames build with no document at /.
          expect(got.status).toBe(200)
          expect(got.body).toBe(s.files['frame.html']!)
          return
        }
        const local = answerStatic(site, new Request(`http://127.0.0.1${target}`))
        // A path that does not decode: web:serve answers 400, Front Door the refused name's 404.
        expect(got.status).toBe(local.status === 400 ? 404 : local.status)
        if (local.status !== 200) return
        expect(got.body).toBe(await local.text())
        // Content-Type comes from the blob's properties unless the table sets it.
        const tableSetsType = Object.keys(headersForPath(s.table, path)).some(k => k.toLowerCase() === 'content-type')
        const localHeaders = Object.fromEntries([...local.headers].filter(([name]) => name !== 'content-type' || tableSetsType))
        const cdnHeaders = Object.fromEntries(Object.entries(got.headers).filter(([name]) => name in localHeaders || name === 'set-cookie'))
        expect(cdnHeaders).toEqual(bucket === 'web-frames' ? localHeaders : { ...localHeaders, 'set-cookie': 'x=1' })
      })
    }

    it(`${bucket} has at most 100 rules of at most five actions and ten conditions`, () => {
      expect(rules.length).toBeGreaterThan(0)
      expect(rules.length).toBeLessThanOrEqual(100)
      for (const r of rules) {
        const actions = (r.rewrite === null ? 0 : 1) + (r.caching === null ? 0 : 1) + r.set.length + r.delete.length
        expect({ rule: r.kind, actions: actions >= 1 && actions <= 5, conditions: r.conditions.length <= 10 }).toEqual({ rule: r.kind, actions: true, conditions: true })
      }
    })
  }
})
