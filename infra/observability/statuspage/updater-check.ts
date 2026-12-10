/**
 * The local stand-in for the status page (OPS-04 M3) while Statuspage and Grafana Cloud wait on #580 D: the page set
 * up by `apply.ts statuspage`, then the updater moving it from the deploy's alerts, end to end, at production's pace.
 *
 *   bun run infra/observability/statuspage/updater-check.ts [--report <file.md>] [--keep]
 *
 * It needs Docker and the pinned images of the drill and the synthetic checks, on loopback ports only. It:
 * 1. starts a fake Statuspage (fake.ts) and runs `apply.ts statuspage --env production` against it twice: the first
 *    run turns email subscriptions on and adds the seven components and four templates, the second writes nothing;
 * 2. starts Prometheus with every enabled PromQL rule the deploy loads (rules.ts; evaluated every minute and scraped
 *    every minute, as Synthetic Monitoring reports a run a minute from each location), a stand-in for Synthetic
 *    Monitoring's results (`probe_success` of the three checks from the three locations), and Alertmanager with the
 *    deploy's routing (alertmanager/config.ts) pointed at a local webhook;
 * 3. bundles the updater as `apply.ts synthetics --env production` does (with this Alertmanager's address) and runs it
 *    with k6 every 60 seconds, as Synthetic Monitoring would;
 * 4. plays the scenario below and checks the page after each run:
 *    - every check passes, and a person has set API to "partial outage": nothing changes;
 *    - every check fails from every location, and SyntheticCheckFailing for nexgile-workspace is silenced: Web app
 *      turns degraded within 5 minutes; API stays as the person set it; Agent tasks stays operational;
 *    - the silence expires and an open incident names Agent tasks: it stays operational for two runs;
 *    - the incident is resolved: Agent tasks turns degraded at the next run;
 *    - every check passes again: Web app and Agent tasks return to operational; API stays as the person set it; they
 *      stay operational until 22 minutes after the outage began, when a slow burn alert may have fired after the fix;
 * 5. checks that every updater run passed, no token appeared in any output, and no rule failed to evaluate.
 * It writes the timeline and results (`--report`) and stops what it started (unless `--keep`). Exit 0 when all hold.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { renderAlertmanagerConfig } from '../alertmanager/config.ts'
import { main as apply } from '../apply.ts'
import { IMAGES } from '../drill/drill.ts'
import { deployableRuleFiles, ruleFileYaml } from '../rules.ts'
import { CHECKS, PROBES } from '../synthetics/checks.ts'
import { K6_IMAGE } from '../synthetics/run-local.ts'
import { bundleUpdater } from './bundle.ts'
import { FakeStatuspage } from './fake.ts'
import { runUpdater, type UpdaterRun } from './local.ts'

export const PORTS = { prometheus: 19290, exporter: 19291, webhook: 19292, alertmanager: 19293, statuspage: 19294 } as const
const ROOT = resolve(import.meta.dir, '..', '..', '..')
const RUN_EVERY_MS = 60_000

interface Args {
  report?: string
  keep: boolean
  timeoutMinutes: number
}

function parseArgs(argv: string[]): Args {
  const args: Args = { keep: false, timeoutMinutes: 10 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--keep') args.keep = true
    else if (a === '--report') args.report = argv[++i]
    else if (a === '--timeout-minutes') args.timeoutMinutes = Number(argv[++i])
    else throw new Error(`unknown argument ${a} (bun run infra/observability/statuspage/updater-check.ts [--report <file>] [--timeout-minutes 10] [--keep])`)
  }
  if (!Number.isFinite(args.timeoutMinutes) || args.timeoutMinutes <= 0) throw new Error('--timeout-minutes must be a positive number')
  return args
}

const docker = (args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })

async function waitFor(what: string, url: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not up yet
    }
    await Bun.sleep(1000)
  }
  throw new Error(`${what} did not answer ${url} within ${Math.round(timeoutMs / 1000)} s`)
}

function prometheusConfig(): string {
  return `global:
  scrape_interval: 60s
  evaluation_interval: 60s
rule_files: ['/etc/check/rules/*.yaml']
alerting:
  alertmanagers:
    - static_configs:
        - targets: ['127.0.0.1:${PORTS.alertmanager}']
scrape_configs:
  - job_name: synthetic-monitoring
    honor_labels: true
    static_configs:
      - targets: ['127.0.0.1:${PORTS.exporter}']
`
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  if (docker(['version', '--format', '{{.Server.Version}}']).status !== 0) {
    console.error('Docker is not running: the check needs it.')
    return 1
  }
  for (const image of [IMAGES.prometheus, IMAGES.alertmanager, K6_IMAGE]) {
    if (docker(['image', 'inspect', image]).status !== 0 && docker(['pull', image]).status !== 0) {
      console.error(`could not pull ${image}`)
      return 1
    }
  }

  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    console.log(line)
  }
  const results: Array<{ what: string; ok: boolean; detail: string }> = []
  const result = (what: string, ok: boolean, detail: string) => {
    results.push({ what, ok, detail })
    console.log(`[updater-check] ${ok ? 'ok' : 'FAILED'}: ${what}: ${detail}`)
  }

  const page = new FakeStatuspage().start(PORTS.statuspage)
  const startedAt = new Date()
  const t0 = Date.now()
  const seconds = () => Math.round((Date.now() - t0) / 1000)
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-statuspage-check-'))
  const started: string[] = []
  let failing = false
  const exporter = Bun.serve({
    hostname: '127.0.0.1',
    port: PORTS.exporter,
    fetch: () =>
      new Response(
        `# TYPE probe_success gauge\n${CHECKS.flatMap((c) => PROBES.map((p) => `probe_success{job="${c.job}",instance="https://app.local.invalid${c.path}",probe="${p}"} ${failing ? 0 : 1}`)).join('\n')}\n`,
        { headers: { 'content-type': 'text/plain; version=0.0.4' } },
      ),
  })
  const pages: string[] = []
  const webhook = Bun.serve({
    hostname: '127.0.0.1',
    port: PORTS.webhook,
    async fetch(req) {
      const body = (await req.json()) as { alerts: Array<{ status: string; labels: Record<string, string> }> }
      for (const a of body.alerts) if (new URL(req.url).pathname === '/page') pages.push(`${a.status} ${a.labels.alertname}${a.labels.job ? `{job=${a.labels.job}}` : ''}`)
      return new Response('ok')
    },
  })

  const timeline: Array<{ at: number; event: string; statuses: string }> = []
  const short = () =>
    ['Web app', 'API', 'Agent tasks']
      .map((n) => `${n}: ${page.named(n).status.replace('_performance', '').replace('_outage', ' outage')}`)
      .join(', ')
  const note = (event: string) => {
    timeline.push({ at: seconds(), event, statuses: short() })
    console.log(`[updater-check] ${seconds()} s: ${event} (${short()})`)
  }

  let ok = true
  try {
    // 1. The page as the deploy makes it
    const env = { NEXGILE_STATUSPAGE_URL: page.url, NEXGILE_STATUSPAGE_PAGE_ID: page.pageId, NEXGILE_STATUSPAGE_TOKEN: page.token }
    const out: string[] = []
    const first = await apply(['statuspage', '--env', 'production'], { env, log: (l) => out.push(l), error: (l) => out.push(l) })
    const firstWrites = page.writes().length
    page.requests = []
    const second = await apply(['statuspage', '--env', 'production'], { env, log: (l) => out.push(l), error: (l) => out.push(l) })
    result(
      '`apply.ts statuspage --env production` sets the page up, then finds it unchanged',
      first === 0 && second === 0 && page.components.length === 7 && page.templates.length === 4 && page.settings.allow_email_subscribers && page.writes().length === 0,
      `exit ${first} then ${second}; ${firstWrites} writes then ${page.writes().length}; ${page.components.length} components, ${page.templates.length} incident templates, email subscriptions ${page.settings.allow_email_subscribers ? 'on' : 'off'}`,
    )
    for (const l of out.filter((x) => x.includes('statuspage:'))) say(`apply.ts said: \`${l.trim()}\``)
    if (out.join('\n').includes(page.token)) result('apply.ts never prints the key', false, 'it did')

    // 2. Prometheus, Alertmanager and the results stand-in
    mkdirSync(join(dir, 'rules'))
    const files = deployableRuleFiles(ROOT).filter((f) => f.kind === 'prometheus')
    for (const f of files) writeFileSync(join(dir, 'rules', f.name), ruleFileYaml(f))
    writeFileSync(join(dir, 'prometheus.yml'), prometheusConfig())
    writeFileSync(join(dir, 'alertmanager.yml'), renderAlertmanagerConfig({ pageUrl: `http://127.0.0.1:${PORTS.webhook}/page`, ticketUrl: `http://127.0.0.1:${PORTS.webhook}/ticket` }))
    spawnSync('chmod', ['-R', 'a+rX', dir])
    chmodSync(dir, 0o755)
    const name = (what: string) => `nexgile-statuspage-check-${what}-${process.pid}`
    const run = (n: string, argv: string[]) => {
      const r = docker(['run', '-d', '--rm', '--name', n, '--network', 'host', ...argv])
      if (r.status !== 0) throw new Error(`docker run ${n}: ${r.stderr.trim()}`)
      started.push(n)
    }
    run(name('alertmanager'), ['-v', `${dir}/alertmanager.yml:/etc/check/alertmanager.yml:ro`, IMAGES.alertmanager,
      '--config.file=/etc/check/alertmanager.yml', `--web.listen-address=127.0.0.1:${PORTS.alertmanager}`, '--cluster.listen-address=', '--storage.path=/alertmanager'])
    run(name('prometheus'), ['-v', `${dir}/prometheus.yml:/etc/check/prometheus.yml:ro`, '-v', `${dir}/rules:/etc/check/rules:ro`, IMAGES.prometheus,
      '--config.file=/etc/check/prometheus.yml', `--web.listen-address=127.0.0.1:${PORTS.prometheus}`, '--storage.tsdb.path=/prometheus'])
    await waitFor('Alertmanager', `http://127.0.0.1:${PORTS.alertmanager}/-/ready`, 60_000)
    await waitFor('Prometheus', `http://127.0.0.1:${PORTS.prometheus}/-/ready`, 60_000)
    const am = `http://127.0.0.1:${PORTS.alertmanager}/api/v2`

    // 3. The updater as production's check runs it
    const source = await bundleUpdater({ api: page.url, pageId: page.pageId, alertsUrl: `${am}/alerts`, alertsUser: '' }, { local: true })
    const runs: Array<UpdaterRun & { at: number }> = []
    const once = async (): Promise<UpdaterRun> => {
      const began = Date.now()
      const r = await runUpdater(source, { statuspage: page.token })
      runs.push({ ...r, at: seconds() })
      const changes = r.lines.filter((l) => / -> /.test(l))
      note(`updater run ${runs.length}: k6 exit ${r.exit}${changes.length ? `; ${changes.join('; ')}` : '; no change'}`)
      await Bun.sleep(Math.max(0, RUN_EVERY_MS - (Date.now() - began)))
      return r
    }
    const until = async (what: string, done: () => boolean): Promise<number | null> => {
      const from = Date.now()
      const deadline = from + args.timeoutMinutes * 60_000
      while (Date.now() < deadline) {
        await once()
        if (done()) return Math.round((Date.now() - from) / 1000)
      }
      console.log(`[updater-check] gave up waiting: ${what}`)
      return null
    }

    // 4. The scenario
    page.named('API').status = 'partial_outage'
    note('a person sets API to partial outage; every check passes')
    // two scrapes and an evaluation of the passing results first
    await Bun.sleep(130_000)
    await once()
    await once()
    result('with every check passing, nothing changes (and the person\'s API status stays)', runs.every((r) => r.exit === 0) && page.writes().length === 0 && page.named('API').status === 'partial_outage', `${page.writes().length} changes; ${short()}`)

    const silence = (await (
      await fetch(`${am}/silences`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          matchers: [
            { name: 'alertname', value: 'SyntheticCheckFailing', isRegex: false, isEqual: true },
            { name: 'job', value: 'nexgile-workspace', isRegex: false, isEqual: true },
          ],
          startsAt: new Date().toISOString(),
          endsAt: new Date(Date.now() + 3_600_000).toISOString(),
          createdBy: 'updater-check',
          comment: 'the workspace check is known to fail (stand-in)',
        }),
      })
    ).json()) as { silenceID: string }
    failing = true
    const failedAt = Date.now()
    note('every check starts failing from every location; SyntheticCheckFailing for nexgile-workspace is silenced')
    const degraded = await until('Web app degraded', () => page.named('Web app').status === 'degraded_performance')
    const silenced = page.named('Agent tasks').status === 'operational'
    result('Web app turns degraded within 5 minutes of the web check failing', degraded !== null && degraded <= 300, degraded === null ? 'it did not' : `after ${degraded} s`)
    result("API stays as the person set it although its check fails", page.named('API').status === 'partial_outage', short())
    result('Agent tasks stays operational while its alert is silenced', silenced, short())

    await fetch(`${am}/silence/${silence.silenceID}`, { method: 'DELETE' })
    const incident = page.openIncident('Starting workspaces is not working', ['Agent tasks'])
    note('the silence expires; an open incident names Agent tasks')
    await once()
    await once()
    const held = page.named('Agent tasks').status === 'operational' && runs.at(-1)!.lines.includes('left Agent tasks operational: named by an open incident or maintenance')
    result('Agent tasks stays operational for two runs while an open incident names it', held, short())

    page.unresolved = page.unresolved.filter((i) => i.id !== incident.id)
    note('the incident is resolved')
    const afterIncident = await until('Agent tasks degraded', () => page.named('Agent tasks').status === 'degraded_performance')
    result('Agent tasks turns degraded at the next run once the incident is resolved', afterIncident !== null && afterIncident <= 2 * (RUN_EVERY_MS / 1000) + 30, afterIncident === null ? 'it did not' : `after ${afterIncident} s`)

    failing = false
    note('every check passes again')
    const recovered = await until('Web app and Agent tasks operational', () => page.named('Web app').status === 'operational' && page.named('Agent tasks').status === 'operational')
    result(
      'Web app and Agent tasks return to operational once the checks pass (the 5-minute failure window and the burn alerts clear first); API stays as the person set it',
      recovered !== null && page.named('API').status === 'partial_outage',
      recovered === null ? `they did not: ${short()}` : `after ${recovered} s; ${short()}`,
    )

    // The slow burns (30-minute and 6-hour windows, `for: 15m`) may fire only now; they are not the page's
    let watched = 0
    let flapped = false
    while (recovered !== null && (Date.now() < failedAt + 22 * 60_000 || watched < 3)) {
      await once()
      watched++
      if (page.named('Web app').status !== 'operational' || page.named('Agent tasks').status !== 'operational') flapped = true
    }
    const firing = ((await (await fetch(`${am}/alerts?silenced=false&inhibited=false`)).json()) as Array<{ labels: Record<string, string> }>).map((a) => a.labels.alertname!)
    const lateSlow = [...new Set(firing.filter((n) => /BudgetBurnSlow$/.test(n)))]
    result(
      'after recovery the page stays operational until 22 minutes after the outage began, whatever slow alert fires meanwhile',
      recovered !== null && !flapped,
      `${watched} more runs; ${short()}; firing in Alertmanager at the end: ${lateSlow.length ? lateSlow.join(', ') : 'no slow burn'}`,
    )

    // 5. The runs themselves, and the rules
    const failed = runs.filter((r) => r.exit !== 0)
    result('every updater run passed (k6 exit 0)', failed.length === 0, `${runs.length - failed.length} of ${runs.length}`)
    result('no run printed the Statuspage key', runs.every((r) => !r.output.includes(page.token)), `${runs.length} runs read`)
    const rules = (await (await fetch(`http://127.0.0.1:${PORTS.prometheus}/api/v1/rules`)).json()) as { data: { groups: Array<{ rules: Array<{ name: string; health: string; lastError?: string }> }> } }
    const broken = rules.data.groups.flatMap((g) => g.rules).filter((r) => r.health === 'err')
    result('every rule evaluates without an error', broken.length === 0, broken.length ? broken.map((r) => `${r.name}: ${r.lastError}`).join('; ') : `${rules.data.groups.reduce((n, g) => n + g.rules.length, 0)} rules`)
    const otherMoves = page.writes().filter((w) => !['Web app', 'Agent tasks'].some((n) => w.path.endsWith(`/components/${page.named(n).id}`)))
    result('the updater changed nothing but Web app and Agent tasks', otherMoves.length === 0, `${page.writes().length} status changes in all`)
    say(`Pages that reached the page receiver meanwhile: ${[...new Set(pages)].join(', ') || 'none'}.`)
  } catch (err) {
    ok = false
    console.error(err instanceof Error ? err.message : String(err))
  } finally {
    exporter.stop(true)
    webhook.stop(true)
    page.stop()
    if (args.keep) console.log(`[updater-check] --keep: left running ${started.join(', ')}; config in ${dir}`)
    else {
      for (const n of started) docker(['rm', '-f', n])
      rmSync(dir, { recursive: true, force: true })
    }
  }

  ok = ok && results.length > 0 && results.every((r) => r.ok)
  const report = [
    `# Status page updater, local check, ${startedAt.toISOString()}`,
    '',
    `Prometheus (${IMAGES.prometheus.split('@')[0]}) with the deploy's PromQL rules, Alertmanager (${IMAGES.alertmanager.split('@')[0]}) with its routing, a stand-in for Synthetic Monitoring's results (3 checks from ${PROBES.join(', ')}, scraped every 60 s), a fake Statuspage (statuspage/fake.ts), and the bundled updater run with ${K6_IMAGE.split('@')[0]} every 60 s.`,
    '',
    '| Seconds | Event | Web app, API, Agent tasks after it |',
    '|---|---|---|',
    ...timeline.map((t) => `| ${t.at} | ${t.event.replace(/\|/g, '\\|')} | ${t.statuses} |`),
    '',
    '| Check | Result | Detail |',
    '|---|---|---|',
    ...results.map((r) => `| ${r.what} | ${r.ok ? 'passed' : 'FAILED'} | ${r.detail.replace(/\|/g, '\\|')} |`),
    '',
    ...lines,
    '',
    ok ? `Result: all ${results.length} checks passed.` : 'Result: FAILED (see the rows above).',
  ]
  console.log(report.join('\n'))
  if (args.report) writeFileSync(args.report, `${report.join('\n')}\n`)
  return ok ? 0 : 1
}

if (import.meta.main) process.exit(await main())
