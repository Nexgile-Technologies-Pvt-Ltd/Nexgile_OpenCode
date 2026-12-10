/**
 * The local stand-in for the deploy's observability step (OPS-04 M2) while the Grafana Cloud stacks wait on #580 D:
 * `apply.ts all` against the same open-source services Grafana Cloud runs (Mimir's ruler, Alertmanager and query
 * API, Loki's ruler, Grafana), then the checks that the backend took everything and evaluates it.
 *
 *   bun run infra/observability/apply-check.ts [--report <file.md>] [--keep]
 *
 * It needs Docker and the pinned images below, published on loopback ports only. It:
 * 1. starts Mimir (ruler with its config API, Alertmanager), Loki (ruler with its config API) and Grafana, and makes a
 *    Grafana service account token (Editor) as the deploy's would be;
 * 2. runs `apply.ts all --env staging`: every check below reads the backend, not apply.ts's output;
 * 3. checks that each ruler holds exactly the groups rules.ts loads (Mimir and Loki parse each expression when it is
 *    written), that Alertmanager holds the rendered routing, that the folder holds the six dashboards and the deploy
 *    marker is there;
 * 4. waits until both rulers have evaluated every group and checks that no rule failed to evaluate;
 * 5. runs `apply.ts all` again (no rule group or Alertmanager write: everything unchanged) and `runner-alerts`
 *    (the query parses and no runner alert fired).
 * Exit 0 when every check holds.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { canonical, dashboardFiles, main as apply, namespaceOf } from './apply.ts'
import { renderAlertmanagerConfig } from './alertmanager/config.ts'
import { deployableRuleFiles, type RuleGroup } from './rules.ts'

export const CHECK_IMAGES = {
  mimir: 'grafana/mimir:2.17.0@sha256:614146229384e3dd3367d98cbd9ddc195dffe13fdfb88d77520148f09735fa8f',
  loki: 'grafana/loki:3.5.3@sha256:3165cecce301ce5b9b6e3530284b080934a05cd5cafac3d3d82edcb887b45ecd',
  // The local otel profile's image: its Grafana is the one the dashboards are drawn for
  grafana: 'grafana/otel-lgtm:0.41.2@sha256:79dbbe04d810bfe93fd0310610a1643ba4ed420e7432143a810e71e9cba2541e',
} as const
export const CHECK_PORTS = { mimir: 19009, loki: 19110, grafana: 19300 } as const

const ROOT = resolve(import.meta.dir, '..', '..')

export const MIMIR_CONFIG = `multitenancy_enabled: false
target: all,alertmanager
server:
  http_listen_port: 9009
  log_level: warn
common:
  storage:
    backend: filesystem
    filesystem:
      dir: /data/common
blocks_storage:
  filesystem:
    dir: /data/blocks
  tsdb:
    dir: /data/tsdb
  bucket_store:
    sync_dir: /data/tsdb-sync
ruler_storage:
  backend: filesystem
  filesystem:
    dir: /data/rules
alertmanager_storage:
  backend: filesystem
  filesystem:
    dir: /data/alertmanager
alertmanager:
  data_dir: /data/am
  poll_interval: 5s
  enable_api: true
  external_url: http://127.0.0.1:${CHECK_PORTS.mimir}/alertmanager
ruler:
  enable_api: true
  rule_path: /data/ruler
  evaluation_interval: 15s
  poll_interval: 5s
  alertmanager_url: http://127.0.0.1:9009/alertmanager
ingester:
  ring:
    replication_factor: 1
    instance_addr: 127.0.0.1
    kvstore:
      store: inmemory
store_gateway:
  sharding_ring:
    replication_factor: 1
`

export const LOKI_CONFIG = `auth_enabled: false
server:
  http_listen_port: 3100
  grpc_listen_port: 9095
  log_level: warn
common:
  path_prefix: /tmp/loki
  instance_addr: 127.0.0.1
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory
  storage:
    filesystem:
      chunks_directory: /tmp/loki/chunks
      rules_directory: /tmp/loki/rules
schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h
limits_config:
  allow_structured_metadata: true
# The ruler's config API needs a store it can write (the local one only reads)
storage_config:
  use_thanos_objstore: true
  object_store:
    filesystem:
      dir: /tmp/loki/objects
ruler_storage:
  backend: filesystem
  filesystem:
    dir: /tmp/loki/rulestore
ruler:
  rule_path: /tmp/loki/rules-temp
  evaluation_interval: 15s
  poll_interval: 5s
  enable_api: true
analytics:
  reporting_enabled: false
`

function docker(args: string[]) {
  return spawnSync('docker', args, { encoding: 'utf8' })
}

async function waitFor(what: string, url: string, timeoutMs: number, init?: RequestInit): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, init)).ok) return
    } catch {}
    await Bun.sleep(1000)
  }
  throw new Error(`${what} was not ready within ${timeoutMs / 1000} s (${url})`)
}

interface PromRules {
  data: { groups: Array<{ name: string; file: string; lastEvaluation: string; rules: Array<{ name: string; health: string; lastError?: string }> }> }
}

async function main(argv = process.argv.slice(2)): Promise<number> {
  const reportAt = argv.indexOf('--report')
  const report = reportAt >= 0 ? argv[reportAt + 1] : undefined
  const keep = argv.includes('--keep')
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-apply-check-'))
  writeFileSync(join(dir, 'mimir.yaml'), MIMIR_CONFIG)
  writeFileSync(join(dir, 'loki.yaml'), LOKI_CONFIG)
  spawnSync('chmod', ['-R', 'a+rX', dir])
  chmodSync(dir, 0o755)
  mkdirSync(join(dir, 'out'))

  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    console.log(line)
  }
  const problems: string[] = []
  const check = (ok: boolean, line: string) => {
    say(`- ${ok ? 'PASS' : 'FAIL'} ${line}`)
    if (!ok) problems.push(line)
  }
  const names = { mimir: `nexgile-apply-check-mimir-${process.pid}`, loki: `nexgile-apply-check-loki-${process.pid}`, grafana: `nexgile-apply-check-grafana-${process.pid}` }
  const started: string[] = []
  const run = (name: string, argvRun: string[]) => {
    const r = docker(['run', '-d', '--rm', '--name', name, ...argvRun])
    if (r.status !== 0) throw new Error(`docker run ${name}: ${r.stderr.trim()}`)
    started.push(name)
  }
  const mimir = `http://127.0.0.1:${CHECK_PORTS.mimir}`
  const loki = `http://127.0.0.1:${CHECK_PORTS.loki}`
  const grafana = `http://127.0.0.1:${CHECK_PORTS.grafana}`
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
  try {
    say(`# apply.ts against a local Mimir, Loki and Grafana (${new Date().toISOString()})`)
    say('')
    say(`Images: ${Object.values(CHECK_IMAGES).join(', ')}. Commit ${sha}.`)
    say('')
    run(names.mimir, ['-p', `127.0.0.1:${CHECK_PORTS.mimir}:9009`, '--tmpfs', '/data:uid=10001', '-v', `${dir}/mimir.yaml:/etc/check/mimir.yaml:ro`, CHECK_IMAGES.mimir, '-config.file=/etc/check/mimir.yaml'])
    run(names.loki, ['-p', `127.0.0.1:${CHECK_PORTS.loki}:3100`, '-v', `${dir}/loki.yaml:/etc/check/loki.yaml:ro`, CHECK_IMAGES.loki, '-config.file=/etc/check/loki.yaml'])
    run(names.grafana, ['-p', `127.0.0.1:${CHECK_PORTS.grafana}:3000`, CHECK_IMAGES.grafana])
    await waitFor('Mimir', `${mimir}/ready`, 120_000)
    await waitFor('Loki', `${loki}/ready`, 120_000)
    await waitFor('Grafana', `${grafana}/api/health`, 180_000)

    // The deploy's Grafana credential: a service account with the Editor role and a token of its own
    const admin = { authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}`, 'content-type': 'application/json' }
    const account = (await (await fetch(`${grafana}/api/serviceaccounts`, { method: 'POST', headers: admin, body: JSON.stringify({ name: 'nexgile-deploy', role: 'Editor' }) })).json()) as { id: number }
    const token = (await (await fetch(`${grafana}/api/serviceaccounts/${account.id}/tokens`, { method: 'POST', headers: admin, body: JSON.stringify({ name: 'apply-check' }) })).json()) as { key: string }
    if (!token.key) throw new Error('Grafana made no service account token')

    const env = {
      NEXGILE_OBS_MIMIR_URL: mimir,
      NEXGILE_OBS_MIMIR_USER: 'anonymous',
      NEXGILE_OBS_LOKI_URL: loki,
      NEXGILE_OBS_LOKI_USER: 'anonymous',
      NEXGILE_OBS_ALERTMANAGER_URL: mimir,
      NEXGILE_OBS_TOKEN: 'local-stand-in',
      NEXGILE_OBS_GRAFANA_URL: grafana,
      NEXGILE_OBS_GRAFANA_TOKEN: token.key,
      NEXGILE_ALERTS_PAGE_WEBHOOK_URL: 'http://127.0.0.1:19092/page',
      NEXGILE_ALERTS_TICKET_WEBHOOK_URL: 'http://127.0.0.1:19092/ticket',
      GITHUB_SHA: sha,
      GITHUB_REPOSITORY: 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode',
    }
    const out: string[] = []
    const applyRun = async (args: string[]) => {
      out.length = 0
      const code = await apply(args, { env, log: (l) => out.push(l), error: (l) => out.push(`error: ${l}`) })
      return { code, text: out.join('\n') }
    }

    say('## 1. `apply.ts all --env staging`')
    say('')
    const first = await applyRun(['all', '--env', 'staging'])
    say('```')
    say(first.text.split('\n').filter((l) => !l.startsWith('  ')).join('\n'))
    say('```')
    say('')
    check(first.code === 0, `exit ${first.code}`)

    const files = deployableRuleFiles(ROOT)
    for (const [kind, base, url] of [['prometheus', '/prometheus/config/v1/rules', mimir], ['loki', '/loki/api/v1/rules', loki]] as const) {
      const held = (Bun.YAML.parse(await (await fetch(`${url}${base}`)).text()) ?? {}) as Record<string, RuleGroup[]>
      const wanted = files.filter((f) => f.kind === kind)
      const wantedGroups = wanted.flatMap((f) => f.groups.map((g) => `${namespaceOf(f)}/${g.name}`)).sort()
      const heldGroups = Object.entries(held).flatMap(([ns, gs]) => gs.map((g) => `${ns}/${g.name}`)).sort()
      const rules = Object.values(held).flat().reduce((n, g) => n + g.rules.length, 0)
      check(canonical(heldGroups) === canonical(wantedGroups), `${kind === 'loki' ? 'Loki' : 'Mimir'}'s ruler holds the ${wantedGroups.length} groups of ${wanted.length} files (${rules} rules), and nothing else`)
    }
    const am = await fetch(`${mimir}/api/v1/alerts`)
    const amHeld = am.ok ? ((Bun.YAML.parse(await am.text()) as { alertmanager_config: string }).alertmanager_config) : ''
    const rendered = renderAlertmanagerConfig({ pageUrl: env.NEXGILE_ALERTS_PAGE_WEBHOOK_URL, ticketUrl: env.NEXGILE_ALERTS_TICKET_WEBHOOK_URL })
    check(am.ok && canonical(Bun.YAML.parse(amHeld)) === canonical(Bun.YAML.parse(rendered)), "Mimir's Alertmanager holds the rendered routing")
    // Mimir starts the tenant's Alertmanager at its next poll of the stored configuration (406 until then)
    let amStatus = 0
    for (const until = Date.now() + 60_000; Date.now() < until; await Bun.sleep(2000)) {
      amStatus = (await fetch(`${mimir}/alertmanager/api/v2/status`, { headers: { accept: 'application/json' } })).status
      if (amStatus === 200) break
    }
    check(amStatus === 200, `Mimir's Alertmanager runs it (GET /alertmanager/api/v2/status answered ${amStatus})`)
    const bearer = { authorization: `Bearer ${token.key}` }
    const search = (await (await fetch(`${grafana}/api/search?type=dash-db&folderUIDs=nexgile`, { headers: bearer })).json()) as Array<{ uid: string; title: string }>
    const uids = dashboardFiles().map((d) => d.uid).sort()
    check(canonical(search.map((s) => s.uid).sort()) === canonical(uids), `Grafana's folder nexgile holds the ${uids.length} dashboards: ${search.map((s) => s.title).sort().join(', ')}`)
    const marks = (await (await fetch(`${grafana}/api/annotations?tags=deploy&tags=staging`, { headers: bearer })).json()) as Array<{ text: string }>
    check(marks.length === 1 && marks[0]!.text === `Deploy of ${sha.slice(0, 12)} to staging`, `the deploy marker is there: "${marks[0]?.text ?? 'none'}"`)

    say('')
    say('## 2. Both rulers evaluate every group')
    say('')
    const deadline = Date.now() + 120_000
    let evaluated: Array<{ who: string; groups: PromRules['data']['groups'] }> = []
    while (Date.now() < deadline) {
      evaluated = []
      for (const [who, url] of [['Mimir', mimir], ['Loki', loki]] as const) {
        const r = await fetch(`${url}/prometheus/api/v1/rules`)
        evaluated.push({ who, groups: r.ok ? ((await r.json()) as PromRules).data.groups : [] })
      }
      if (evaluated.every((e) => e.groups.length > 0 && e.groups.every((g) => !g.lastEvaluation.startsWith('0001-')))) break
      await Bun.sleep(3000)
    }
    for (const { who, groups } of evaluated) {
      const rules = groups.flatMap((g) => g.rules)
      const failed = rules.filter((r) => r.health === 'err' || (r.lastError ?? '') !== '')
      check(groups.length > 0 && groups.every((g) => !g.lastEvaluation.startsWith('0001-')), `${who} evaluated all ${groups.length} groups`)
      check(failed.length === 0, `${who}: ${rules.length} rules, ${failed.length} failed to evaluate${failed.map((r) => `; ${r.name}: ${r.lastError}`).join('')}`)
    }

    say('')
    say('## 3. A second deploy, and the runner-promote gate')
    say('')
    const second = await applyRun(['all', '--env', 'staging'])
    say('```')
    say(second.text.split('\n').filter((l) => !l.startsWith('  ')).join('\n'))
    say('```')
    say('')
    check(second.code === 0 && /metrics ruler: 0 created, 0 changed, \d+ unchanged, 0 deleted/.test(second.text) && /log ruler: 0 created, 0 changed, \d+ unchanged, 0 deleted/.test(second.text) && second.text.includes('alertmanager: configuration unchanged'), 'nothing changed in either ruler or in Alertmanager')
    const gate = await applyRun(['runner-alerts', '--env', 'staging'])
    say('```')
    say(gate.text)
    say('```')
    say('')
    check(gate.code === 0, `runner-alerts exit ${gate.code}: Mimir parsed the query and no runner alert fired`)
    say('')
    say(problems.length === 0 ? 'Result: the backend took and evaluates everything apply.ts sends.' : `Result: FAILED (${problems.length})`)
  } catch (err) {
    problems.push(err instanceof Error ? err.message : String(err))
    console.error(problems.at(-1))
  } finally {
    if (keep) console.log(`[apply-check] --keep: left running ${started.join(', ')}`)
    else for (const name of started) docker(['rm', '-f', name])
    rmSync(dir, { recursive: true, force: true })
  }
  if (report) writeFileSync(report, `${lines.join('\n')}\n`)
  return problems.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
