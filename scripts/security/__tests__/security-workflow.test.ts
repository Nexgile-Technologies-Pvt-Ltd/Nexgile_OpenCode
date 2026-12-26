/**
 * The shape of .github/workflows/security.yml and its configuration files (OPS-05 steps 2 and 3): which
 * jobs run on which events with which permissions, that every tool is pinned (and every binary has its
 * SHA-256), that each job uses its config, and that Dependabot covers actions, Docker base images and bun.
 * The workflow cannot run here (no Actions runner); these checks keep it from drifting from the issue.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import * as yaml from 'js-yaml'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { exceptionProblems } from '../audit-deployables'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf-8')

type Job = { name?: string; 'runs-on'?: string; 'timeout-minutes'?: number; permissions?: Record<string, string>; needs?: string[]; if?: string; steps?: Array<Record<string, any>> }
const workflowText = read('.github/workflows/security.yml')
const workflow = yaml.load(workflowText) as { on: Record<string, any>; permissions: Record<string, string>; env: Record<string, string>; jobs: Record<string, Job> }
const runOf = (job: string) => (workflow.jobs[job]!.steps ?? []).map(s => String(s.run ?? '')).join('\n')
const SCAN_JOBS = ['sast', 'custom-rules', 'dependencies', 'secrets', 'workflows', 'iac']

describe('security.yml: events, jobs and permissions', () => {
  it('runs on pull requests, nightly and by hand (with the full-history option), never on pull_request_target', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'schedule', 'workflow_dispatch'])
    expect(workflow.on.schedule[0].cron).toMatch(/^\d+ \d+ \* \* \*$/)
    expect(workflow.on.workflow_dispatch.inputs.full_history.type).toBe('boolean')
  })

  it('has the six scan jobs of the issue and the report job, each named as its required check', () => {
    expect(Object.keys(workflow.jobs)).toEqual([...SCAN_JOBS, 'report'])
    for (const job of [...SCAN_JOBS, 'report']) expect(workflow.jobs[job]!.name).toBe(job)
  })

  it('reads contents only; security-events: write only in sast, issues: write only in report', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(workflow.jobs.sast!.permissions).toEqual({ contents: 'read', 'security-events': 'write' })
    expect(workflow.jobs.report!.permissions).toEqual({ contents: 'read', issues: 'write' })
    for (const job of ['custom-rules', 'dependencies', 'secrets', 'workflows', 'iac']) expect(workflow.jobs[job]!.permissions).toBeUndefined()
  })

  it('every job finishes within 15 minutes, and the code-scanning upload only runs when the owner turns it on', () => {
    for (const [name, job] of Object.entries(workflow.jobs)) expect(job['timeout-minutes'], name).toBeLessThanOrEqual(15)
    const upload = workflow.jobs.sast!.steps!.find(s => String(s.uses ?? '').startsWith('github/codeql-action/upload-sarif@'))!
    expect(upload.if).toContain("vars.CODE_SCANNING == 'on'")
  })

  it('the report runs after every scan job, never for a pull request, only on main', () => {
    const report = workflow.jobs.report!
    expect(report.needs).toEqual(SCAN_JOBS)
    expect(report.if).toContain("github.event_name != 'pull_request'")
    expect(report.if).toContain("github.ref == 'refs/heads/main'")
    expect(report.if).toContain('!cancelled()')
    expect(runOf('report')).toContain('bun scripts/security/scan-report.ts')
  })

  it('no checkout keeps the token in the repository config', () => {
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const checkout = job.steps!.find(s => String(s.uses ?? '').startsWith('actions/checkout@'))!
      expect(checkout.with['persist-credentials'], name).toBe(false)
    }
  })
})

describe('security.yml: pinned tools', () => {
  it('every tool version is exact and every downloaded binary has a recorded SHA-256', () => {
    for (const tool of ['SEMGREP', 'GITLEAKS', 'OSV_SCANNER', 'TRIVY']) expect(workflow.env[`${tool}_VERSION`], tool).toMatch(/^\d+\.\d+\.\d+$/)
    for (const tool of ['GITLEAKS', 'OSV_SCANNER', 'TRIVY']) expect(workflow.env[`${tool}_SHA256`], tool).toMatch(/^[0-9a-f]{64}$/)
    expect(workflow.env.BUN_VERSION).toBe('1.4.4')
  })

  it('SEMGREP_VERSION is the version requirements.txt pins, every package there has a hash, and both Semgrep jobs install from it', () => {
    const requirements = read('security/semgrep/requirements.txt')
    expect(requirements).toContain(`semgrep==${workflow.env.SEMGREP_VERSION} \\`)
    const pins = requirements.split('\n').filter(line => /^[a-z0-9][a-z0-9._-]*==/i.test(line))
    expect(pins.length).toBeGreaterThan(10)
    const blocks = requirements.split(/\n(?=[a-z0-9][a-z0-9._-]*==)/i).filter(b => /^[a-z0-9]/i.test(b))
    for (const block of blocks) expect(block, block.split(' ')[0]).toContain('--hash=sha256:')
    expect(read('security/semgrep/requirements.in')).toContain(`semgrep==${workflow.env.SEMGREP_VERSION}`)
    for (const job of ['sast', 'custom-rules']) expect(runOf(job)).toContain('bash scripts/security/install-semgrep.sh')
  })

  it('each binary is installed by install-tool.sh, which knows it', () => {
    const script = read('scripts/security/install-tool.sh')
    const tools = [...workflowText.matchAll(/install-tool\.sh (\S+)/g)].map(m => m[1]!)
    expect(tools.sort()).toEqual(['gitleaks', 'osv-scanner', 'trivy'])
    for (const tool of tools) expect(script).toContain(`  ${tool})\n`)
  })

  it('install-semgrep.sh stops before installing when the versions disagree or none is given', () => {
    const venv = mkdtempSync(join(tmpdir(), 'semgrep-venv-'))
    try {
      const mismatch = Bun.spawnSync(['bash', join(ROOT, 'scripts/security/install-semgrep.sh'), join(venv, 'v')], { env: { ...process.env, SEMGREP_VERSION: '1.0.0' } })
      expect(mismatch.exitCode).toBe(1)
      expect(mismatch.stderr.toString()).toContain('does not pin semgrep==1.0.0')
      const none = Bun.spawnSync(['bash', join(ROOT, 'scripts/security/install-semgrep.sh'), join(venv, 'v')], { env: { ...process.env, SEMGREP_VERSION: '' } })
      expect(none.exitCode).toBe(1)
      expect(none.stderr.toString()).toContain('SEMGREP_VERSION must be a version')
      expect(existsSync(join(venv, 'v'))).toBe(false)
    } finally {
      rmSync(venv, { recursive: true, force: true })
    }
  })

  // #839: Semgrep prints "A new version of Semgrep is available" on standard error once a newer release is out,
  // and install-semgrep.sh read both streams, so both Semgrep jobs failed at install. A fake python3 on PATH makes
  // a venv whose semgrep prints what each case needs; nothing is downloaded.
  describe('install-semgrep.sh: the installed version', () => {
    const version = workflow.env.SEMGREP_VERSION!
    const install = (semgrep: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'semgrep-fake-'))
      try {
        mkdirSync(join(dir, 'path'))
        writeFileSync(join(dir, 'semgrep'), `#!/bin/sh\n${semgrep}\n`, { mode: 0o755 })
        const python = [
          '#!/bin/sh',
          '[ "$1 $2" = "-m venv" ] || exit 2',
          'mkdir -p "$3/bin"',
          `printf '#!/bin/sh\\nexit 0\\n' > "$3/bin/python"`,
          `cp '${join(dir, 'semgrep')}' "$3/bin/semgrep"`,
          'chmod 0755 "$3/bin/python" "$3/bin/semgrep"',
        ].join('\n')
        writeFileSync(join(dir, 'path', 'python3'), `${python}\n`, { mode: 0o755 })
        const result = Bun.spawnSync(['bash', join(ROOT, 'scripts/security/install-semgrep.sh'), join(dir, 'venv')], {
          env: { ...process.env, PATH: `${join(dir, 'path')}:${process.env.PATH}`, SEMGREP_VERSION: version },
        })
        return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }

    it('accepts the pinned version when Semgrep also prints its update notice on standard error', () => {
      const result = install(`echo; echo 'A new version of Semgrep is available. See https://semgrep.dev/docs/upgrading' >&2; echo '${version}'`)
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain(`Installed semgrep ${version}`)
    })

    it('turns the update check off for the version call', () => {
      const result = install(`[ "$SEMGREP_ENABLE_VERSION_CHECK" = 0 ] || exit 3; echo '${version}'`)
      expect(result.exitCode).toBe(0)
    })

    it('still fails when the installed Semgrep is another version', () => {
      const result = install(`echo '0.0.1'`)
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(`semgrep reports '0.0.1', not ${version}`)
    })

    it('still fails, with what Semgrep wrote, when --version does not run', () => {
      const result = install(`echo 'broken install' >&2; exit 7`)
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('semgrep --version failed: broken install')
    })
  })
})

describe('security.yml: what each job runs', () => {
  it('sast: the TypeScript registry rules at ERROR, only new findings on a pull request, its own rule tests excluded', () => {
    const run = runOf('sast')
    expect(run).toContain('--config p/typescript --severity ERROR --error --metrics=off')
    expect(run).toContain('--baseline-commit "$BASE_SHA"')
    expect(run).toContain('--exclude security/semgrep/tests')
  })

  it('custom-rules: the rule tests first, then every finding fails', () => {
    const steps = workflow.jobs['custom-rules']!.steps!.map(s => String(s.run ?? ''))
    const test = steps.findIndex(r => r.includes('scan --test --metrics=off --config security/semgrep security/semgrep/tests'))
    const scan = steps.findIndex(r => r.includes('scan --config security/semgrep --error'))
    expect(test).toBeGreaterThan(-1)
    expect(scan).toBeGreaterThan(test)
  })

  it('dependencies: both tools through the production filter, against the base on a pull request, no install scripts', () => {
    const run = runOf('dependencies')
    expect(run).toContain('bash scripts/security/scan-dependencies.sh . "$RUNNER_TEMP/head"')
    expect(run).toContain('git worktree add --detach "$RUNNER_TEMP/base" "$BASE_SHA"')
    expect(run).toContain('--baseline "$RUNNER_TEMP/base-findings.json"')
    expect(run).toContain('bun install --frozen-lockfile --ignore-scripts')
    expect(read('scripts/security/scan-dependencies.sh')).toContain('bun audit --json --audit-level=high')
    expect(read('scripts/security/scan-dependencies.sh')).toContain('osv-scanner scan source --lockfile')
  })

  it('secrets: redacted, with .gitleaks.toml; the pull request range, the full history by hand, the tree and recent commits nightly', () => {
    const run = runOf('secrets')
    expect(run).toContain('--redact=100 --config .gitleaks.toml')
    expect(run).toContain('git --log-opts="${BASE_SHA}..${HEAD_SHA}" .')
    expect(run).toContain('git --log-opts="--all" .')
    expect(run).toContain('scan secrets-tree dir .')
    expect(run).toContain('--log-opts="--since=8.days.ago"')
    expect(workflow.jobs.secrets!.steps![0]!.with['fetch-depth']).toBe(0)
  })

  it('workflows and iac run their checks with their waiver file', () => {
    expect(runOf('workflows')).toContain('bun scripts/security/check-workflows.ts')
    const iac = runOf('iac')
    expect(iac).toContain('trivy config --skip-check-update --severity HIGH,CRITICAL --exit-code 1')
    expect(iac).toContain('--ignorefile infra/tofu/.trivyignore.yaml ')
    expect(iac).toMatch(/ infra\/ \|\| status=\$\?/)
  })

  it('every scan job keeps its findings for the report, also when it failed', () => {
    for (const job of SCAN_JOBS) {
      const upload = workflow.jobs[job]!.steps!.find(s => String(s.uses ?? '').startsWith('actions/upload-artifact@'))!
      expect(upload.with.name, job).toBe(`findings-${job}`)
      expect(upload.if, job).toBe('${{ !cancelled() }}')
    }
  })
})

describe('configuration files', () => {
  it('Dependabot updates actions, the Docker base images in infra/ and bun every week', () => {
    const config = yaml.load(read('.github/dependabot.yml')) as { version: number; updates: Array<Record<string, any>> }
    expect(config.version).toBe(2)
    const byEcosystem = Object.fromEntries(config.updates.map(u => [u['package-ecosystem'], u]))
    expect(Object.keys(byEcosystem).sort()).toEqual(['bun', 'docker', 'github-actions'])
    expect(byEcosystem.docker!.directory).toBe('/infra')
    expect(byEcosystem.bun!.directory).toBe('/')
    for (const update of config.updates) expect(update.schedule.interval).toBe('weekly')
    expect(readdirSync(join(ROOT, 'infra')).filter(n => n.startsWith('Dockerfile')).length).toBeGreaterThan(0)
  })

  it('.gitleaks.toml extends the default rules and every allow list says why', () => {
    const config = Bun.TOML.parse(read('.gitleaks.toml')) as { extend?: { useDefault?: boolean }; allowlists?: Array<Record<string, unknown>> }
    expect(config.extend?.useDefault).toBe(true)
    for (const entry of config.allowlists ?? []) {
      expect(String(entry.description ?? '').length).toBeGreaterThan(30)
      // An allow list by path alone would hide any secret in those files: pair it with what it allows.
      if (entry.paths) expect(entry.condition === 'AND' && Array.isArray(entry.regexes)).toBe(true)
    }
  })

  // #810. Every expectation here is a yes or no labelled with a variable's name, so a failure never prints a value of
  // that file. gitleaks hands a "line" allow list the finding's line with the newline before it (detect/location.go of
  // 8.30.1), hence the (?:^|\n) at the start of each regex; JavaScript reads these patterns as Go's RE2 does.
  describe('.gitleaks.toml: infra/dev/staging-db.env is allowed its three values only', () => {
    const config = Bun.TOML.parse(read('.gitleaks.toml')) as { allowlists: Array<{ condition?: string; paths?: string[]; regexTarget?: string; regexes?: string[] }> }
    const entry = config.allowlists.find(a => a.paths?.some(p => new RegExp(p).test('infra/dev/staging-db.env')))!
    const regexes = (entry?.regexes ?? []).map(r => new RegExp(r))
    const allowed = (line: string) => regexes.some(r => r.test(line) && r.test(`\n${line}`))
    const lines = read('infra/dev/staging-db.env').split('\n').filter(line => /^[A-Z_]+=/.test(line))
    const nameOf = (line: string) => line.slice(0, line.indexOf('='))
    const valueOf = (name: string) => lines.find(line => nameOf(line) === name)!.slice(name.length + 1)

    it('is the only allow list for that file, by path and line together', () => {
      expect(config.allowlists.filter(a => a.paths?.some(p => new RegExp(p).test('infra/dev/staging-db.env'))).length).toBe(1)
      expect(entry.paths).toEqual(['^infra/dev/staging-db\\.env$'])
      expect(entry.condition).toBe('AND')
      expect(entry.regexTarget).toBe('line')
      expect(regexes.length).toBe(3)
      for (const r of regexes) expect({ regex: r.source, anchored: r.source.startsWith('(?:^|\\n)') && r.source.endsWith('$') }).toEqual({ regex: r.source, anchored: true })
    })

    it('allows the two connection strings and the master key as the file holds them, and nothing else there', () => {
      expect(lines.map(nameOf).sort()).toEqual(['DATABASE_RELAY_URL', 'DATABASE_SYSTEM_URL', 'DATABASE_URL', 'PLATFORM_MASTER_KEY'])
      for (const line of lines) {
        const name = nameOf(line)
        expect({ name, allowed: allowed(line) }).toEqual({ name, allowed: name !== 'DATABASE_RELAY_URL' })
      }
    })

    it('still finds another key, another value under these names, another login or host, and a weaker sslmode', () => {
      const key = valueOf('PLATFORM_MASTER_KEY')
      const app = valueOf('DATABASE_URL')
      const system = valueOf('DATABASE_SYSTEM_URL')
      const cases: Record<string, string> = {
        'another variable': `STAGING_API_KEY=${key}`,
        'a longer key': `PLATFORM_MASTER_KEY=${key}AB`,
        'a key followed by text': `PLATFORM_MASTER_KEY=${key} # note`,
        'a key with a prefix': `X_PLATFORM_MASTER_KEY=${key}`,
        'a key as a shell export': `export PLATFORM_MASTER_KEY=${key}`,
        'another login': `DATABASE_URL=${app.replace('nexgile_dev_app:', 'nexgile_migrator:')}`,
        "the system login under the app's name": `DATABASE_URL=${system}`,
        'another host': `DATABASE_URL=${app.replace('@nexgile-staging-db.fly.dev:', '@nexgile-staging-db.example:')}`,
        'another database': `DATABASE_SYSTEM_URL=${system.replace(':5432/nexgile?', ':5432/postgres?')}`,
        'a weaker sslmode': `DATABASE_SYSTEM_URL=${system.replace('sslmode=verify-full', 'sslmode=require')}`,
        'a second parameter': `DATABASE_URL=${app}&options=x`,
        'two values on one line': `DATABASE_URL=${app} PLATFORM_MASTER_KEY=${key}`,
      }
      for (const [name, line] of Object.entries(cases)) expect({ name, allowed: allowed(line) }).toEqual({ name, allowed: false })
    })
  })

  // The same for the developers' workspaces on Fly.io (the owner's decision of 2026-12-26; docs/cloud/fly.md, "Developers'
  // workspaces"). As above, a failure names a variable and never prints a value of that file.
  describe('.gitleaks.toml: infra/dev/fly-workspaces.env is allowed its three tokens only', () => {
    const FILE = 'infra/dev/fly-workspaces.env'
    const config = Bun.TOML.parse(read('.gitleaks.toml')) as { allowlists: Array<{ condition?: string; paths?: string[]; regexTarget?: string; regexes?: string[] }> }
    const entry = config.allowlists.find(a => a.paths?.some(p => new RegExp(p).test(FILE)))!
    const regexes = (entry?.regexes ?? []).map(r => new RegExp(r))
    const allowed = (line: string) => regexes.some(r => r.test(line) && r.test(`\n${line}`))
    const lines = read(FILE).split('\n').filter(line => /^[A-Z_]+=/.test(line))
    const nameOf = (line: string) => line.slice(0, line.indexOf('='))
    const valueOf = (name: string) => lines.find(line => nameOf(line) === name)!.slice(name.length + 1)
    const TOKENS = ['WORKSPACES_FLY_EGRESS_TOKEN', 'WORKSPACES_FLY_RUNNERS_TOKEN', 'WORKSPACES_RELAY_TOKEN']

    it('is the only allow list for that file, by path and line together', () => {
      expect(config.allowlists.filter(a => a.paths?.some(p => new RegExp(p).test(FILE))).length).toBe(1)
      expect(entry.paths).toEqual(['^infra/dev/fly-workspaces\\.env$'])
      expect(entry.condition).toBe('AND')
      expect(entry.regexTarget).toBe('line')
      expect(regexes.length).toBe(3)
      for (const r of regexes) expect({ regex: r.source, anchored: r.source.startsWith('(?:^|\\n)') && r.source.endsWith('$') }).toEqual({ regex: r.source, anchored: true })
    })

    it('allows the three tokens as the file holds them, and the file names apps of developers only', () => {
      expect(lines.map(nameOf).sort()).toEqual(['WORKSPACES_FLY_EGRESS_APP', 'WORKSPACES_FLY_EGRESS_TOKEN', 'WORKSPACES_FLY_REGION', 'WORKSPACES_FLY_RUNNERS_APP', 'WORKSPACES_FLY_RUNNERS_TOKEN', 'WORKSPACES_RELAY_TOKEN', 'WORKSPACES_RELAY_URL'])
      for (const line of lines) {
        const name = nameOf(line)
        expect({ name, allowed: allowed(line) }).toEqual({ name, allowed: TOKENS.includes(name) })
      }
      // nothing of staging: a developer's platform-api removes the runners it does not know
      for (const name of ['WORKSPACES_FLY_RUNNERS_APP', 'WORKSPACES_FLY_EGRESS_APP', 'WORKSPACES_RELAY_URL']) expect({ name, staging: /staging|prod/.test(valueOf(name)) }).toEqual({ name, staging: false })
    })

    it('still finds another variable, another kind of value under these names, and a token with more after it', () => {
      const relay = valueOf('WORKSPACES_RELAY_TOKEN')
      const runners = valueOf('WORKSPACES_FLY_RUNNERS_TOKEN')
      const cases: Record<string, string> = {
        'another variable': `RUNNER_FLY_API_TOKEN=${runners}`,
        "staging's variable": `STAGING_FLY_API_TOKEN=${runners}`,
        'a token with a prefix': `X_WORKSPACES_FLY_RUNNERS_TOKEN=${runners}`,
        'a token as a shell export': `export WORKSPACES_FLY_RUNNERS_TOKEN=${runners}`,
        'a token followed by text': `WORKSPACES_FLY_RUNNERS_TOKEN=${runners} # note`,
        "a Fly.io token under the relay's name": `WORKSPACES_RELAY_TOKEN=${runners}`,
        "the relay's token under an app's name": `WORKSPACES_FLY_EGRESS_TOKEN=${relay}`,
        'a longer relay token': `WORKSPACES_RELAY_TOKEN=${relay}ab`,
        'a token of another scheme': `WORKSPACES_FLY_RUNNERS_TOKEN=${runners.replace('FlyV1 ', 'Bearer ')}`,
        'two values on one line': `WORKSPACES_RELAY_TOKEN=${relay} WORKSPACES_FLY_RUNNERS_TOKEN=${runners}`,
      }
      for (const [name, line] of Object.entries(cases)) expect({ name, allowed: allowed(line) }).toEqual({ name, allowed: false })
    })
  })

  it('security/dependency-exceptions.json is valid today', () => {
    expect(exceptionProblems(JSON.parse(read('security/dependency-exceptions.json')), new Date())).toEqual([])
  })

  it('every waiver in infra/tofu/.trivyignore.yaml names its files, a reason with its owner, and an expiry', () => {
    // Trivy reads the waivers as YAML only from a file named .yaml or .yml; a plain .trivyignore would cover every file.
    expect(existsSync(join(ROOT, 'infra/tofu/.trivyignore'))).toBe(false)
    const config = yaml.load(read('infra/tofu/.trivyignore.yaml')) as Record<string, unknown>
    expect(Object.keys(config)).toEqual(['misconfigurations'])
    const entries = config.misconfigurations as Array<Record<string, unknown>>
    for (const [i, entry] of entries.entries()) {
      const at = `entry ${i + 1} (${String(entry.id)})`
      expect({ at, keys: Object.keys(entry).sort() }).toEqual({ at, keys: ['expired_at', 'id', 'paths', 'statement'] })
      expect({ at, id: entry.id }).toEqual({ at, id: expect.stringMatching(/^[A-Z]+-\d{4}$/) })
      const paths = entry.paths as string[]
      expect({ at, paths: paths.length > 0 && paths.every(p => /^(?:tofu\/modules|fly)\/[a-z0-9-]+\/[a-z0-9-]+\//.test(p)) }).toEqual({ at, paths: true })
      expect({ at, statement: entry.statement }).toEqual({ at, statement: expect.stringMatching(/^Reason: .+\. Owner: \S+\. Exception row: \d+\.$/) })
      expect({ at, expires: entry.expired_at }).toEqual({ at, expires: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    }
  })

  it('every Semgrep rule has a test file with a positive and a negative case', () => {
    const rules = readdirSync(join(ROOT, 'security/semgrep')).filter(name => name.endsWith('.yml'))
    expect(rules.sort()).toEqual(['child-process-shell-string.yml', 'html-without-sanitiser.yml', 'secret-in-log-call.yml', 'sql-built-from-strings.yml'])
    const tests = readdirSync(join(ROOT, 'security/semgrep/tests'))
    for (const rule of rules) {
      const id = (yaml.load(read(`security/semgrep/${rule}`)) as { rules: Array<{ id: string }> }).rules[0]!.id
      expect(rule).toBe(`${id}.yml`)
      const test = tests.find(name => name.replace(/\.tsx?$/, '') === id)
      expect(test, id).toBeDefined()
      const text = read(`security/semgrep/tests/${test}`)
      expect(text, id).toContain(`// ruleid: ${id}`)
      expect(text, id).toContain(`// ok: ${id}`)
    }
  })
})
