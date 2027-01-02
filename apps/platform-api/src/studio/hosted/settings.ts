/**
 * The settings of the Runtimes for trials (HST-1): `STUDIO_TRIALS_*`. docs/agents/trial-runtime-operators.md has the steps to switch them on.
 *
 * Without STUDIO_TRIALS_PROVIDER there are none, whatever the switch `studio.gaps.hst` of an organisation says. With it, an organisation needs that switch too.
 *
 * Where the machines run is one of the platform's own providers of machines (modules/runners/providers), with settings of its own: each variable
 * `RUNNER_…` of docs/cloud/platform-api.md counts here as `STUDIO_TRIALS_RUNNER_…`. A trial never runs among the workspaces: it has an app or a namespace of its own.
 */
import type { NexgileEnv, RunnersConfig } from '../../config.ts'
import { siteOf } from '../../modules/previews/site.ts'

export const TRIAL_PROVIDERS = ['made-up', 'fly-machines', 'kubernetes'] as const
export type TrialProvider = (typeof TRIAL_PROVIDERS)[number]

/** A model that the trials may use, and what a million tokens of it cost. */
export interface TrialModel {
  /** The name that packages use for it, such as `main`. */
  role: string
  model: string
  inputUsd: number
  outputUsd: number
}

export interface TrialsConfig {
  provider: TrialProvider
  /** The settings of the platform's provider. Null with `made-up`. */
  runners: RunnersConfig | null
  /** The address below which each trial has its own: `https://trials.example.com` gives `https://<label>.trials.example.com`. */
  address: { protocol: 'http:' | 'https:'; host: string }
  place: string
  days: number
  limitUsd: number
  idleMinutes: number
  /** Trials at once, of all organisations together. */
  most: number
  /** What an hour of a machine costs, for the numbers of the operators. */
  hourUsd: number
  /** Addresses of the people who see and end the trials of all organisations. */
  operators: readonly string[]
  /** A maker of models that speaks the Messages API, with a key that no trial ever sees. */
  models: { address: string; key: string; list: readonly TrialModel[] }
  /** Only `made-up`: an administrator's login of a PostgreSQL of this machine, in which each trial gets a database. */
  database: string | null
}

const KNOWN = ['PROVIDER', 'ADDRESS', 'PLACE', 'IMAGE', 'DAYS', 'LIMIT_USD', 'IDLE_MINUTES', 'MOST', 'HOUR_USD', 'OPERATORS', 'MODEL_ADDRESS', 'MODEL_KEY', 'MODELS', 'DATABASE'] as const
const PREFIX = 'STUDIO_TRIALS_'
/** Its secrets, each also as `<name>_FILE`. */
export const TRIAL_SECRETS = [`${PREFIX}MODEL_KEY`, `${PREFIX}DATABASE`] as const
/** What an installation has that does not say it. */
export const TRIAL_USUAL = { days: 14, limitUsd: 20, idleMinutes: 30, most: 20, hourUsd: 0.03 } as const
/** The prices of 28 December 2026. The small one is counted at its price for long prompts, so that a trial never costs more than it says. */
export const DEFAULT_MODELS = 'main=claude-sonnet-5-6:2:10,reserve=claude-opus-5-6:4:20,small=claude-haiku-5-5:0.5:2.5'
const MODEL = /^([a-z0-9][a-z0-9-]{0,62})=([A-Za-z0-9][A-Za-z0-9._/-]{0,199}):(\d{1,4}(?:\.\d{1,6})?):(\d{1,4}(?:\.\d{1,6})?)$/

/** The variables of the platform's provider of machines, as `config.ts` reads them for the workspaces. */
export function runnerVariables(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const own: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(env)) if (!name.startsWith('RUNNER_') && !name.startsWith(PREFIX) && !name.startsWith('NEXGILE_DEV_SHARED')) own[name] = value
  for (const [name, value] of Object.entries(env)) if (name.startsWith(`${PREFIX}RUNNER_`)) own[name.slice(PREFIX.length)] = value
  return { ...own, RUNNER_PROVIDER: env[`${PREFIX}PROVIDER`], RUNNER_IMAGE: env[`${PREFIX}IMAGE`] }
}

export interface TrialsSource {
  env: Record<string, string | undefined>
  nexgileEnv: NexgileEnv
  publicOrigin: string
  /** Reads `runnerVariables` as the platform reads its own. It throws with what is wrong. */
  runnersOf(env: Record<string, string | undefined>): RunnersConfig
}

/** Whether a browser counts both as one site, so that a page at the one can set cookies for the other. */
export const isOfTheSiteOf = (origin: string, url: URL): boolean => URL.canParse(origin) && siteOf(new URL(origin).hostname) === siteOf(url.hostname)

export function parseTrials({ env, nexgileEnv, publicOrigin, runnersOf }: TrialsSource, problems: string[]): TrialsConfig | null {
  const isLocal = nexgileEnv === 'development' || nexgileEnv === 'test'
  const value = (name: (typeof KNOWN)[number]): string => env[PREFIX + name]?.trim() ?? ''
  const wrong = (name: (typeof KNOWN)[number], message: string) => problems.push(`${PREFIX}${name}: ${message}`)
  for (const name of Object.keys(env).filter((one) => one.startsWith(PREFIX)).sort()) {
    const rest = name.slice(PREFIX.length)
    if (!(KNOWN as readonly string[]).includes(rest) && !rest.startsWith('RUNNER_')) problems.push(`${name} is not a setting of the Runtimes for trials (check the name)`)
  }
  const provider = value('PROVIDER')
  if (provider === '' || provider === 'none') return null
  if (!(TRIAL_PROVIDERS as readonly string[]).includes(provider)) {
    wrong('PROVIDER', `"${provider.slice(0, 40)}" is none of ${TRIAL_PROVIDERS.join(', ')} or none`)
    return null
  }
  if (provider === 'made-up' && !isLocal) {
    wrong('PROVIDER', `made-up is for development and tests, and is refused in ${nexgileEnv}`)
    return null
  }
  const number = (name: (typeof KNOWN)[number], usual: number, least: number, most: number, whole = true): number => {
    const text = value(name)
    const read = text === '' ? usual : Number(text)
    if (!Number.isFinite(read) || read < least || read > most || (whole && !Number.isInteger(read))) wrong(name, `must be a ${whole ? 'whole ' : ''}number from ${least} to ${most}`)
    return read
  }

  const url = URL.parse(value('ADDRESS'))
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash) wrong('ADDRESS', 'is needed: an address such as https://trials.example.com, below which each trial has its own')
  else if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:' && /(?:^|\.)localhost$/.test(url.hostname))) wrong('ADDRESS', 'must begin with https:// (http:// only for localhost)')
  else if (url.hostname.length > 200 || /^[\d.]+$|^\[/.test(url.hostname)) wrong('ADDRESS', 'must have a name: each trial puts its own in front of it')
  // a page of a trial must never get a cookie of the platform, and never set one there
  else if (!isLocal && isOfTheSiteOf(publicOrigin, url)) wrong('ADDRESS', "must be on another domain than the platform's own (PLATFORM_PUBLIC_URL): below the same domain, a page of a trial could write and read cookies of ours")

  const place = value('PLACE')
  if (place === '' || place.length > 100) wrong('PLACE', 'is needed: where the machines are, as people say it, such as Europe (Frankfurt)')

  const operators = [...new Set(value('OPERATORS').split(',').map((one) => one.trim().toLowerCase()).filter((one) => one !== ''))]
  for (const one of operators) if (!/^[^\s@]+@[^\s@]+$/.test(one)) wrong('OPERATORS', 'has something that is not an email address')

  const list: TrialModel[] = []
  for (const text of (value('MODELS') || DEFAULT_MODELS).split(',').map((one) => one.trim()).filter((one) => one !== '')) {
    const [, role, model, input, output] = MODEL.exec(text) ?? []
    if (!role || !model) wrong('MODELS', `"${text.slice(0, 80)}" is not <role>=<model>:<US dollars for a million tokens in>:<and out>`)
    else if (list.some((one) => one.role === role)) wrong('MODELS', `names "${role}" twice`)
    else list.push({ role, model, inputUsd: Number(input), outputUsd: Number(output) })
  }
  if (list.length > 0 && !list.some(({ role }) => role === 'main')) wrong('MODELS', 'needs one for the role "main"')
  if (list.length > 20) wrong('MODELS', 'has more than 20')
  const modelAddress = URL.parse(value('MODEL_ADDRESS') || 'https://api.anthropic.com')
  if (!modelAddress || modelAddress.username || modelAddress.password || modelAddress.search || modelAddress.hash || (modelAddress.protocol !== 'https:' && !(isLocal && modelAddress.protocol === 'http:'))) wrong('MODEL_ADDRESS', 'must be an https address')
  const key = value('MODEL_KEY')
  if (key.length < 8 || /\s/.test(key)) wrong('MODEL_KEY', 'is needed: the key of an account at the maker of the models that is for the trials alone, with a limit there')

  const database = value('DATABASE') || null
  if (provider === 'made-up' && (database === null || !/^postgres(?:ql)?:\/\//.test(database))) wrong('DATABASE', "is needed with made-up: an administrator's address of a PostgreSQL on this machine")
  if (provider !== 'made-up' && database !== null) wrong('DATABASE', 'is only for made-up: every other trial brings its own database')

  let runners: RunnersConfig | null = null
  if (provider !== 'made-up') {
    if (!/@sha256:[0-9a-f]{64}$/.test(value('IMAGE'))) wrong('IMAGE', 'is needed: the image of infra/trial, by its digest (…@sha256:<64 hex>)')
    else {
      const machines = runnerVariables(env)
      try {
        runners = runnersOf(machines)
        const app = `${PREFIX}RUNNER_${provider === 'fly-machines' ? 'FLY_APP' : 'K8S_NAMESPACE'}`
        const shared = provider === 'fly-machines' ? env.RUNNER_FLY_APP : (env.RUNNER_K8S_NAMESPACE ?? (env.RUNNER_PROVIDER === 'kubernetes' ? 'nexgile-runners' : undefined))
        const mine = provider === 'fly-machines' ? machines.RUNNER_FLY_APP : (machines.RUNNER_K8S_NAMESPACE ?? 'nexgile-runners')
        // each of the two removes the machines that it does not know
        if (shared !== undefined && shared === mine) problems.push(`${app}: is the place of the workspaces. The trials need one of their own`)
      } catch (err) {
        for (const one of err instanceof Error && 'problems' in err ? (err.problems as string[]) : ['its settings cannot be read']) if (one.startsWith('RUNNER_')) problems.push(PREFIX + one)
      }
    }
  }
  return {
    provider: provider as TrialProvider,
    runners,
    address: { protocol: url?.protocol === 'http:' ? 'http:' : 'https:', host: url?.host ?? '' },
    place,
    days: number('DAYS', TRIAL_USUAL.days, 1, 90),
    limitUsd: number('LIMIT_USD', TRIAL_USUAL.limitUsd, 0.01, 1_000, false),
    idleMinutes: number('IDLE_MINUTES', TRIAL_USUAL.idleMinutes, 5, 1_440),
    most: number('MOST', TRIAL_USUAL.most, 1, 10_000),
    hourUsd: number('HOUR_USD', TRIAL_USUAL.hourUsd, 0, 100, false),
    operators,
    models: { address: modelAddress?.href.replace(/\/+$/, '') ?? '', key, list },
    database,
  }
}

/** The address of one trial, without a slash at the end. */
export const addressOf = ({ address }: Pick<TrialsConfig, 'address'>, label: string): string => `${address.protocol}//${label}.${address.host}`

/** Whether a host is one of a trial, and of which: its label. Null: it is another host. An empty text: it is one of ours, and no trial can have it. */
export function labelOf({ address }: Pick<TrialsConfig, 'address'>, host: string | null): string | null {
  const name = host?.toLowerCase() ?? ''
  if (!name.endsWith(`.${address.host}`)) return null
  const label = name.slice(0, -address.host.length - 1)
  return /^[a-z0-9]{20}$/.test(label) ? label : ''
}
