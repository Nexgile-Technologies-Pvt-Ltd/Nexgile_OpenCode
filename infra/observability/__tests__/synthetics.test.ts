/**
 * The synthetic checks (OPS-04 step 6, infra/observability/synthetics/): the scripts are what apply.ts uploads (the web
 * origin written in once), they name the same organisation, workspace and protocol as the rest of the repository, the
 * silent-check rule names every check, and no script carries a secret. The certificate checks are HTTP checks of the
 * app's and the frames site's origins, each named by the certificate rules. With Docker and the pinned k6 image, k6 parses
 * every rendered script (`k6 inspect`, no network).
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { ORG_SLUG as SETUP_ORG, WORKSPACE_NAME as SETUP_WORKSPACE } from '../../../scripts/ops/synthetic-setup.ts'
import { deployableRuleFiles } from '../rules.ts'
import { appUrlOf, BASE_URL_PLACEHOLDER, CHECKS, framesUrlOf, HTTP_SETTINGS, JOB_PREFIX, PROBES, renderScript, smCheck, SYNTHETICS_DIR, tlsChecks } from '../synthetics/checks.ts'
import { failureReason, K6_IMAGE, parseOptions } from '../synthetics/run-local.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const BASE = 'https://app.staging.example.test'
const source = (script: string) => readFileSync(join(SYNTHETICS_DIR, script), 'utf8')

describe('the checks', () => {
  test('one script each, holding the web origin placeholder once; jobs are ours and unique; 60 s from 3 locations', () => {
    expect(CHECKS.map((c) => c.job)).toEqual(['nexgile-web', 'nexgile-api', 'nexgile-workspace'])
    expect(new Set(CHECKS.map((c) => c.job)).size).toBe(CHECKS.length)
    for (const c of CHECKS) {
      expect(c.job.startsWith(JOB_PREFIX)).toBe(true)
      expect(source(c.script).split(BASE_URL_PLACEHOLDER).length - 1).toBe(1)
      expect(c.frequencyMs).toBe(60_000)
      expect(c.timeoutMs).toBeLessThanOrEqual(c.frequencyMs)
    }
    expect(PROBES.length).toBeGreaterThanOrEqual(3)
    expect(CHECKS.find((c) => c.job === 'nexgile-workspace')!.kind).toBe('browser')
  })

  test('renderScript writes the origin in once and refuses anything but an origin', () => {
    const web = CHECKS[0]!
    const rendered = renderScript(web, BASE)
    expect(rendered).toContain(`'${BASE}'`)
    expect(rendered).not.toContain(BASE_URL_PLACEHOLDER)
    for (const bad of ['https://app.example.test/', 'https://app.example.test/x', 'app.example.test', 'javascript:alert(1)', "https://a.test'+x"]) {
      expect(() => renderScript(web, bad)).toThrow(/not an origin/)
    }
    const dir = mkdtempSync(join(tmpdir(), 'synthetics-'))
    try {
      writeFileSync(join(dir, 'web.js'), `const a = '${BASE_URL_PLACEHOLDER}'; const b = '${BASE_URL_PLACEHOLDER}'`)
      expect(() => renderScript(web, BASE, dir)).toThrow(/2 times/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('smCheck: the script base64 as the API takes bytes, scripted or browser settings, probes sorted, the environment as a label', () => {
    for (const c of CHECKS) {
      const body = smCheck(c, { baseUrl: BASE, env: 'staging', probeIds: [30, 7, 12] })
      expect(body.job).toBe(c.job)
      expect(body.target).toBe(`${BASE}${c.path}`)
      expect([body.frequency, body.timeout, body.enabled, body.alertSensitivity, body.basicMetricsOnly]).toEqual([60_000, c.timeoutMs, true, 'none', true])
      expect(body.probes).toEqual([7, 12, 30])
      expect(body.labels).toEqual([
        { name: 'env', value: 'staging' },
        { name: 'owner', value: 'OPS-04' },
      ])
      const settings = body.settings as Record<string, { script: string }>
      expect(Object.keys(settings)).toEqual([c.kind])
      expect(Buffer.from(settings[c.kind]!.script, 'base64').toString('utf8')).toBe(renderScript(c, BASE))
    }
  })

  test('the workspace check names the organisation and workspace synthetic-setup.ts makes and the protocol version; its wake fits the timeout', () => {
    const ws = source('workspace.js')
    expect(ws).toContain(`export const ORG_SLUG = '${SETUP_ORG}'`)
    expect(ws).toContain(`export const WORKSPACE_NAME = '${SETUP_WORKSPACE}'`)
    expect(ws).toContain(`export const PROTOCOL_VERSION = '${PROTOCOL_VERSION}'`)
    // The wake and the run before the sign-out fit the check's timeout, with room for the sign-out
    const wake = Number(/export const WAKE_MS = (\d+)/.exec(ws)?.[1])
    const budget = Number(/export const RUN_BUDGET_MS = (\d+)/.exec(ws)?.[1])
    const timeout = CHECKS.find((c) => c.script === 'workspace.js')!.timeoutMs
    expect(wake).toBe(45_000)
    expect(budget).toBeGreaterThan(wake)
    expect(timeout - budget).toBeGreaterThanOrEqual(10_000)
    // the credentials come from the secret store only, and the session always ends
    expect(ws).toContain("secrets.get('nexgile-synthetic-email')")
    expect(ws).toContain("secrets.get('nexgile-synthetic-password')")
    expect(ws).toMatch(/finally \{[\s\S]*\/api\/v1\/auth\/sign-out/)
  })

  test('no script holds an email address, a token or a password value', () => {
    for (const c of CHECKS) {
      const text = source(c.script)
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/)
      expect(text).not.toMatch(/\b(ghp_|glc_|glsa_|eyJ)[A-Za-z0-9_-]{8,}/)
      expect(text).not.toMatch(/password\s*[:=]\s*['"][^'"]+['"]/i)
    }
  })

  test('SyntheticCheckSilent names every check, and the failure rule reads every job of ours', () => {
    const rules = deployableRuleFiles(ROOT).find((f) => f.name === 'synthetics.yaml')!.groups.flatMap((g) => g.rules)
    const silent = String(rules.find((r) => r.alert === 'SyntheticCheckSilent')!.expr)
    expect([...silent.matchAll(/job="([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(CHECKS.map((c) => c.job).sort())
    const failures = String(rules.find((r) => r.record === 'nexgile:synthetic_failures:5m')!.expr)
    expect(failures).toContain(`job=~"${JOB_PREFIX}.+"`)
    expect(String(rules.find((r) => r.record === 'nexgile_synthetic_web_up')!.expr)).toContain('job="nexgile-web"')
  })

  test("appUrlOf fills the environment's domain, and names what is missing", () => {
    expect(appUrlOf('staging', { NEXGILE_STAGING_DOMAIN: 'staging.example.test' })).toBe('https://app.staging.example.test')
    expect(appUrlOf('production', { NEXGILE_PRODUCTION_DOMAIN: 'example.test' })).toBe('https://app.example.test')
    expect(() => appUrlOf('staging', {})).toThrow(/NEXGILE_STAGING_DOMAIN/)
    expect(() => appUrlOf('staging', { NEXGILE_STAGING_DOMAIN: 'x.test/evil' })).toThrow(/not an https origin/)
    expect(() => appUrlOf('nowhere', {})).toThrow(/not found/)
    expect(framesUrlOf('production', { NEXGILE_PRODUCTION_FRAMES_DOMAIN: 'frames.test' })).toBe('https://frames.frames.test')
    expect(() => framesUrlOf('staging', { NEXGILE_STAGING_DOMAIN: 'staging.example.test' })).toThrow('the staging frames origin needs NEXGILE_STAGING_FRAMES_DOMAIN')
  })
})

describe('the certificate checks', () => {
  const tls = tlsChecks({ app: BASE, frames: 'https://frames.staging.example.test' })
  const rules = () => deployableRuleFiles(ROOT).find((f) => f.name === 'synthetics.yaml')!.groups.flatMap((g) => g.rules)

  test("one HTTP check of each https origin, every 5 minutes, jobs of ours that no k6 check has", () => {
    expect(tls.map((c) => [c.job, c.kind, c.target, c.frequencyMs])).toEqual([
      ['nexgile-tls-app', 'http', `${BASE}/`, 300_000],
      ['nexgile-tls-frames', 'http', 'https://frames.staging.example.test/frame.html', 300_000],
    ])
    for (const c of tls) {
      expect(c.job.startsWith(JOB_PREFIX)).toBe(true)
      expect(CHECKS.some((k) => k.job === c.job)).toBe(false)
      expect(c.timeoutMs).toBeLessThan(c.frequencyMs)
    }
  })

  test('as the API takes it: no script, https required, no redirect followed, the same probes and labels as the rest', () => {
    const body = smCheck(tls[1]!, { baseUrl: BASE, env: 'staging', probeIds: [30, 7, 12] })
    expect(body).toMatchObject({ job: 'nexgile-tls-frames', target: 'https://frames.staging.example.test/frame.html', frequency: 300_000, probes: [7, 12, 30], alertSensitivity: 'none' })
    expect(body.settings).toEqual({ http: { method: 'GET', ipVersion: 'V4', noFollowRedirects: true, failIfNotSSL: true } })
    expect(body.settings).toEqual({ http: HTTP_SETTINGS })
    expect(body.labels).toEqual([{ name: 'env', value: 'staging' }, { name: 'owner', value: 'OPS-04' }])
  })

  test('TlsCertificateUnknown names every certificate check; the expiry rules read them all; SyntheticCheckFailing none', () => {
    const unknown = String(rules().find((r) => r.alert === 'TlsCertificateUnknown')!.expr)
    expect([...unknown.matchAll(/job="([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(tls.map((c) => c.job).sort())
    for (const name of ['TlsCertificateExpiring', 'TlsCertificateExpiringSoon']) {
      const expr = String(rules().find((r) => r.alert === name)!.expr)
      expect(expr).toContain('probe_ssl_earliest_cert_expiry{job=~"nexgile-tls-.+"}')
      for (const c of tls) expect(new RegExp('^nexgile-tls-.+$').test(c.job)).toBe(true)
    }
    const failing = String(rules().find((r) => r.alert === 'SyntheticCheckFailing')!.expr)
    expect(failing.match(/job!~"nexgile-statuspage\|nexgile-tls-\.\+"/g)).toHaveLength(2)
  })
})

const k6 = spawnSync('docker', ['image', 'inspect', K6_IMAGE], { encoding: 'utf8' }).status === 0
if (!k6) console.log(`[synthetics] Docker or ${K6_IMAGE} is not here: skipping k6 inspect`)

describe.if(k6)('k6 parses every rendered script', () => {
  for (const c of CHECKS) {
    test(c.script, () => {
      const dir = mkdtempSync(join(tmpdir(), 'synthetics-k6-'))
      try {
        writeFileSync(join(dir, c.script), renderScript(c, BASE))
        const out = spawnSync('docker', ['run', '--rm', '--network', 'none', '--user', `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`, '-v', `${dir}:/scripts:ro`, K6_IMAGE, 'inspect', `/scripts/${c.script}`], { encoding: 'utf8', timeout: 60_000 })
        expect([out.status, out.stderr.trim()]).toEqual([0, ''])
        const options = JSON.parse(out.stdout) as { thresholds?: Record<string, unknown> }
        expect(Object.keys(options.thresholds ?? {})).toEqual(['checks'])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 70_000)
  }
})

describe('run-local.ts', () => {
  test('options: an origin, checks by name with or without the prefix, whole rounds and seconds', () => {
    expect(parseOptions([])).toEqual({ web: 'http://localhost:5180', checks: CHECKS, rounds: 1, everySeconds: 60 })
    const picked = parseOptions(['--checks', 'web,nexgile-workspace', '--rounds', '3', '--every', '30', '--web', 'http://127.0.0.1:6100'])
    expect(typeof picked === 'string' ? picked : { ...picked, checks: picked.checks.map((c) => c.job) }).toEqual({ web: 'http://127.0.0.1:6100', checks: ['nexgile-web', 'nexgile-workspace'], rounds: 3, everySeconds: 30 })
    expect(parseOptions(['--checks', 'web,specs'])).toMatch(/^--checks takes web, api, workspace$/)
    expect(parseOptions(['--rounds', '0'])).toMatch(/whole number/)
    expect(parseOptions(['--every', '1.5'])).toMatch(/whole number/)
    expect(parseOptions(['--web', 'http://localhost:5180/app'])).toMatch(/origin/)
    expect(parseOptions(['--rounds'])).toBe('--rounds needs a value')
    expect(parseOptions(['--other', 'x'])).toBe('unknown argument --other')
  })

  test("a failed run's reason is k6's error line, else its exit code", () => {
    const output = 'time="2026-12-10T18:00:00Z" level=error msg="Uncaught (in promise) GoError: workspace check failed at gateway: closed 1006\\nat probe (file:///scripts/workspace.js:91:3)" executor=shared-iterations'
    expect(failureReason(output, 99)).toBe('workspace check failed at gateway: closed 1006')
    expect(failureReason('level=error msg="index.html: status 502"', 99)).toBe('index.html: status 502')
    expect(failureReason('checks.........: 0.00% 0 out of 3', 99)).toBe('k6 exited 99')
  })
})

