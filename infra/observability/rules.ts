/**
 * The rules a ruler loads (OPS-04 M2): the files of `infra/observability/alerts/` (PromQL) and of its `logs/` folder
 * (LogQL) without the rules that are off. A rule with `enabled: "false"` waits for another issue's metric
 * (`waits_for`) or is raised by another system (`delivered_by`), so no ruler may load it; everything else is loaded as
 * it is. The deploy (`apply.ts`) and the local drill (`drill/drill.ts`) both load what `deployableRuleFiles` returns.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { logRuleFiles, promRuleFiles } from './check-alerts.ts'

export interface RuleGroup {
  name: string
  interval?: string
  rules: Array<Record<string, unknown>>
}

export interface DeployableRuleFile {
  /** `slo-api.yaml`, or `logs/platform-logs.yaml` for a log rule file. */
  name: string
  kind: 'prometheus' | 'loki'
  groups: RuleGroup[]
  /** The alerting rules left out because they are off. */
  skipped: string[]
}

export interface DeployOptions {
  /** Cap every alerting rule's `for` at this many seconds (the drill's short run); left as it is when not given. */
  forCapSeconds?: number
  /** Set every group's evaluation interval (the drill's 10 s). */
  groupInterval?: string
}

/** Seconds of a Prometheus duration such as `1h30m`, `15m` or `30s`. */
export function durationSeconds(value: string): number {
  const units: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86_400, w: 604_800, y: 31_536_000 }
  let total = 0
  let rest = value
  for (const m of value.matchAll(/(\d+)(ms|[smhdwy])/g)) {
    total += Number(m[1]) * units[m[2]!]!
    rest = rest.replace(m[0], '')
  }
  if (rest !== '' || value === '') throw new Error(`not a duration: ${value}`)
  return total
}

/** One rule file as its ruler loads it. */
export function deployableRules(path: string, kind: DeployableRuleFile['kind'], options: DeployOptions = {}): DeployableRuleFile {
  const doc = Bun.YAML.parse(readFileSync(path, 'utf8')) as { groups: RuleGroup[] }
  const skipped: string[] = []
  const groups: RuleGroup[] = []
  for (const group of doc.groups) {
    const rules = group.rules.filter((rule) => {
      const labels = (rule.labels ?? {}) as Record<string, unknown>
      if (typeof rule.alert === 'string' && String(labels.enabled) === 'false') {
        skipped.push(rule.alert)
        return false
      }
      return true
    }).map((rule) => {
      if (options.forCapSeconds === undefined || typeof rule.for !== 'string') return rule
      return durationSeconds(rule.for) > options.forCapSeconds ? { ...rule, for: `${options.forCapSeconds}s` } : rule
    })
    // A group whose every rule is off is left out: a ruler refuses a group without rules
    if (rules.length === 0) continue
    groups.push({ ...group, ...(options.groupInterval ? { interval: options.groupInterval } : {}), rules })
  }
  return { name: kind === 'loki' ? `logs/${basename(path)}` : basename(path), kind, groups, skipped }
}

/** Every rule file of the repository as its ruler loads it (files whose every rule is off are left out). */
export function deployableRuleFiles(repoRoot: string, options: DeployOptions = {}): DeployableRuleFile[] {
  return [
    ...promRuleFiles(repoRoot).map((p) => deployableRules(p, 'prometheus', options)),
    ...logRuleFiles(repoRoot).map((p) => deployableRules(p, 'loki', options)),
  ].filter((f) => f.groups.length > 0)
}

/** The YAML a ruler reads for one file. */
export function ruleFileYaml(file: DeployableRuleFile): string {
  return `# Generated from infra/observability/alerts/${file.name} by infra/observability/rules.ts; edit that file.\n${Bun.YAML.stringify({ groups: file.groups }, null, 2)}\n`
}
