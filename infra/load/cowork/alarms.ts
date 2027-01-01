/**
 * Which alarms ring while the walk with many at once goes on (LST-4): a Prometheus on this machine with our own rules (infra/observability/alerts), as
 * they are and with their real waiting times, reads the numbers of the programs. It answers which rules held and which rang, and from when to when.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { IMAGES } from '../../observability/drill/drill.ts'
import { deployableRuleFiles, ruleFileYaml } from '../../observability/rules.ts'
import { Container, freePort } from '../agents/container.ts'
import { until } from '../agents/installation.ts'

export interface Rang {
  name: string
  severity: string
  /** `pending`: what it watches for was there, and not long enough. */
  state: 'pending' | 'firing'
  /** Milliseconds since 1970. */
  from: number
  to: number
}
const EVERY_SECONDS = 10

export class Alarms {
  private constructor(private readonly container: Container, private readonly address: string, private readonly folder: string) {}

  /** `targets`: the internal ports of the programs, by a name for each. */
  static async watch(targets: Record<string, number>): Promise<Alarms> {
    const folder = mkdtempSync(join(tmpdir(), 'cowork-load-alarms-'))
    mkdirSync(join(folder, 'rules'))
    for (const file of deployableRuleFiles(resolve(import.meta.dir, '../../..'), { groupInterval: `${EVERY_SECONDS}s` })) {
      if (file.kind !== 'loki') writeFileSync(join(folder, 'rules', file.name), ruleFileYaml(file))
    }
    const scrape = {
      job_name: 'nexgile-platform-api', metrics_path: '/metrics',
      static_configs: Object.entries(targets).map(([name, port]) => ({ targets: [`127.0.0.1:${port}`], labels: { role: name } })),
    }
    // JSON is YAML too
    writeFileSync(join(folder, 'prometheus.yml'), JSON.stringify({ global: { scrape_interval: `${EVERY_SECONDS}s`, evaluation_interval: `${EVERY_SECONDS}s` }, rule_files: ['/etc/walk/rules/*.yaml'], scrape_configs: [scrape] }))
    for (const path of [folder, join(folder, 'rules')]) chmodSync(path, 0o755)
    const port = await freePort()
    const container = await Container.run(`cowork-load-alarms-${crypto.randomUUID().slice(0, 8)}`, [
      '--network', 'host', '--volume', `${folder}:/etc/walk:ro`, IMAGES.prometheus, '--config.file=/etc/walk/prometheus.yml', `--web.listen-address=127.0.0.1:${port}`, '--storage.tsdb.path=/prometheus',
    ])
    const alarms = new Alarms(container, `http://127.0.0.1:${port}`, folder)
    try {
      await until('the alarms', async () => fetch(`${alarms.address}/-/ready`).then(({ ok }) => ok, () => false), 60_000)
      return alarms
    } catch (error) {
      await alarms.close()
      throw error
    }
  }

  private async ask<T>(path: string, query: Record<string, string>): Promise<T> {
    const got = await fetch(`${this.address}/api/v1/${path}?${new URLSearchParams(query)}`)
    const { data, error } = (await got.json()) as { data: T; error?: string }
    if (!got.ok) throw new Error(`Prometheus: ${error}`)
    return data
  }

  /** Rules that cannot be worked out: one of them never rings. */
  async broken(): Promise<string[]> {
    const { groups } = await this.ask<{ groups: Array<{ rules: Array<{ name: string; health: string; lastError?: string }> }> }>('rules', {})
    return groups.flatMap(({ rules }) => rules.filter(({ health }) => health === 'err').map(({ name, lastError }) => `${name}: ${lastError}`))
  }

  async rang(from: number, to: number): Promise<Rang[]> {
    const { result } = await this.ask<{ result: Array<{ metric: Record<string, string>; values: Array<[number, string]> }> }>('query_range', {
      query: 'max by (alertname, severity, alertstate) (ALERTS)', start: String(from / 1000), end: String(to / 1000), step: String(EVERY_SECONDS),
    })
    return result.map(({ metric, values }) => ({ name: metric.alertname!, severity: metric.severity!, state: metric.alertstate as Rang['state'], from: values[0]![0] * 1000, to: values.at(-1)![0] * 1000 })).sort((a, b) => a.from - b.from)
  }

  /** The number that this question has now; null when there is none. */
  async number(query: string): Promise<number | null> {
    const { result } = await this.ask<{ result: Array<{ value: [number, string] }> }>('query', { query })
    return result[0] ? Number(result[0].value[1]) : null
  }

  async close(): Promise<void> {
    await this.container.remove()
    rmSync(this.folder, { recursive: true, force: true })
  }
}
