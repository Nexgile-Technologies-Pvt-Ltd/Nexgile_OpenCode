/**
 * When the vendor of a model switches it off, as their own pages said it on the day of `END_OF_LIFE`. Whoever reads the pages again writes the new days and
 * that day here. Nothing is asked over the network, so a day can be missing or old: what an area writes down itself always wins (`facts.ts`).
 */
import { MAKER_ENDS } from './maker-ends.ts'
import { modelOfMaker } from './maker-prices.ts'
import { type ConnectionSettings, isClaude, makerFor, vertexModel, type WritingConnection } from './settings.ts'

export const END_OF_LIFE = { day: '2026-12-29' } as const

export interface EndOfModel {
  /** Such as `2027-01-22`. */
  day: string
  /** Whether the vendor has said that it ends then. If not, it works at least until then. */
  isFixed: boolean
  /** What the vendor says to take in its place. */
  instead: string | null
}

type Row = readonly [names: string, day: string, instead?: string]
export interface Page {
  /** Whoever reads these pages again finds them here. */
  readonly page: string
  /** The vendor switches it off on that day. */
  readonly ends: readonly Row[]
  /** The vendor promises it at least until that day. */
  readonly notBefore?: readonly Row[]
}

/** The days hold for Claude at Anthropic and in Azure, and not in Amazon Bedrock and at Google. */
const ANTHROPIC: Page = {
  page: 'https://platform.claude.com/docs/en/about-claude/model-deprecations',
  ends: [
    ['claude-3-haiku-20240307', '2026-04-20', 'claude-haiku-4-5-20251001'],
    ['claude-3-5-haiku-20241022 claude-3-5-haiku-latest', '2026-02-19', 'claude-haiku-4-5-20251001'],
    ['claude-3-7-sonnet-20250219 claude-3-7-sonnet-latest', '2026-02-19', 'claude-sonnet-5-5'],
    ['claude-sonnet-4-20250514 claude-sonnet-4-0', '2026-06-15', 'claude-sonnet-5-5'],
    ['claude-opus-4-20250514 claude-opus-4-0', '2026-06-15', 'claude-opus-4-8'],
    ['claude-opus-4-1-20250805 claude-opus-4-1', '2026-08-05', 'claude-opus-4-8'],
    ['claude-sonnet-4-5-20250929 claude-sonnet-4-5', '2026-11-30', 'claude-sonnet-5-6'],
    ['claude-opus-4-5-20251101 claude-opus-4-5', '2027-01-22', 'claude-opus-5-6'],
  ],
  notBefore: [
    ['claude-haiku-4-5-20251001 claude-haiku-4-5', '2026-10-15'],
    ['claude-opus-4-6', '2027-02-05'],
    ['claude-sonnet-4-6', '2027-02-17'],
    ['claude-opus-4-7', '2027-04-16'],
    ['claude-opus-4-8', '2027-05-28'],
    ['claude-fable-5', '2027-06-09'],
    ['claude-sonnet-5', '2027-06-30'],
    ['claude-opus-5', '2027-07-24'],
    ['claude-fable-5-1', '2027-09-01'],
    ['claude-opus-5-5', '2027-09-22'],
    ['claude-sonnet-5-5', '2027-09-28'],
    ['claude-haiku-5-5', '2027-10-07'],
    ['claude-fable-5-2', '2027-11-09'],
    ['claude-opus-5-6 claude-sonnet-5-6', '2027-12-21'],
  ],
}

const OPENAI: Page = {
  page: 'https://developers.openai.com/api/docs/deprecations',
  ends: [
    ['gpt-5-chat-latest gpt-5-codex gpt-5.1-chat-latest gpt-5.1-codex gpt-5.1-codex-max gpt-5.2-codex', '2026-07-23', 'gpt-5.6-sol'],
    ['gpt-5.1-codex-mini', '2026-07-23', 'gpt-5.6-terra'],
    ['gpt-5.2-chat-latest gpt-5.3-chat-latest', '2026-08-10', 'gpt-5.6-sol'],
    ['gpt-3.5-turbo gpt-3.5-turbo-0125 o4-mini o4-mini-2025-04-16', '2026-10-23', 'gpt-5.6-terra'],
    ['gpt-4 gpt-4-0613 gpt-4-turbo gpt-4-turbo-2024-04-09 gpt-4o-2024-05-13 o1 o1-2024-12-17 o1-pro o1-pro-2025-03-19 o3-mini o3-mini-2025-01-31', '2026-10-23', 'gpt-5.6-sol'],
    ['gpt-4.1-nano gpt-4.1-nano-2025-04-14', '2026-10-23', 'gpt-5.6-luna'],
    ['gpt-5 gpt-5-2025-08-07 gpt-5-pro gpt-5-pro-2025-10-06 o3 o3-2025-04-16 o3-pro o3-pro-2025-06-10', '2026-12-11', 'gpt-6.2-sol'],
    ['gpt-5-mini gpt-5-mini-2025-08-07', '2026-12-11', 'gpt-6.1-terra'],
    ['gpt-5-nano gpt-5-nano-2025-08-07', '2026-12-11', 'gpt-6-luna'],
    ['gpt-4o gpt-4o-2024-08-06 gpt-4o-2024-11-20 gpt-4o-mini gpt-4o-mini-2024-07-18 gpt-4.1 gpt-4.1-2025-04-14 gpt-4.1-mini gpt-4.1-mini-2025-04-14', '2027-01-14', 'gpt-6-luna'],
    ['gpt-5.1 gpt-5.1-2025-11-13 gpt-5.3-codex', '2027-04-01', 'gpt-6.2-sol'],
    ['gpt-5.4-nano gpt-5.4-nano-2026-03-17', '2027-04-01', 'gpt-6-luna'],
  ],
}

/** By the name of the model and not of the deployment. A name without its version stands for the one that ends first. */
const AZURE: Page = {
  page: 'https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule',
  ends: [
    ['o1 o1-2024-12-17 o1-pro o1-pro-2025-03-19 o3 o3-2025-04-16 o3-pro o3-pro-2025-06-10', '2026-11-19', 'gpt-5.6-sol'],
    ['o3-mini o3-mini-2025-01-31 o4-mini o4-mini-2025-04-16', '2026-11-19', 'gpt-5.6-terra'],
    ['gpt-4o gpt-4o-2024-05-13', '2027-01-14', 'gpt-5.1'],
    ['gpt-5 gpt-5-2025-08-07 gpt-5-nano gpt-5-nano-2025-08-07', '2027-02-09'],
    ['gpt-5-codex', '2027-03-17'],
    ['gpt-5-pro gpt-5-pro-2025-10-06', '2027-04-07'],
    ['gpt-4o-2024-08-06 gpt-4o-2024-11-20 gpt-4o-mini gpt-4o-mini-2024-07-18 gpt-4.1-mini gpt-4.1-mini-2025-04-14', '2027-04-14', 'gpt-6-luna'],
    ['gpt-4.1 gpt-4.1-2025-04-14 gpt-4.1-nano gpt-4.1-nano-2025-04-14', '2027-04-14'],
    ['gpt-5.1-codex gpt-5.1-codex-mini', '2027-05-15'],
    ['gpt-5.1-codex-max', '2027-05-18'],
    ['gpt-5.2 gpt-5.2-2025-12-11', '2027-06-08'],
    ['gpt-5-mini gpt-5-mini-2025-08-07 gpt-5.1 gpt-5.1-2025-11-13 gpt-5.2-codex', '2027-07-13'],
    ['gpt-5.3-codex', '2027-08-24'],
    ['gpt-5.4 gpt-5.4-2026-03-05', '2027-09-02'],
    ['gpt-5.4-pro gpt-5.4-pro-2026-03-05', '2027-09-07'],
    ['gpt-5.4-mini gpt-5.4-mini-2026-03-17 gpt-5.4-nano gpt-5.4-nano-2026-03-17', '2027-09-21'],
    ['gpt-5.5 gpt-5.5-2026-04-24 gpt-6.1-terra', '2027-10-26'],
    ['gpt-5.6-luna gpt-5.6-sol gpt-5.6-terra gpt-6-astra', '2028-01-11'],
    ['deepseek-v4-pro', '2028-02-22'],
    ['gpt-6-luna gpt-6-sol gpt-6.1-sol', '2028-03-11'],
  ],
}

/** Without the region before the name, such as `eu.`. In the regions of the US government Claude Sonnet 4.5 ends 19 days later. */
const BEDROCK: Page = {
  page: 'https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html',
  ends: [
    ['anthropic.claude-3-haiku-20240307-v1:0 anthropic.claude-3-sonnet-20240229-v1:0', '2026-11-27'],
    ['anthropic.claude-3-5-sonnet-20240620-v1:0 anthropic.claude-3-5-sonnet-20241022-v2:0 anthropic.claude-3-7-sonnet-20250219-v1:0', '2026-11-13'],
    ['anthropic.claude-sonnet-4-20250514-v1:0', '2026-10-14'],
    ['ai21.jamba-1-5-large-v1:0 ai21.jamba-1-5-mini-v1:0', '2026-11-26'],
    ['anthropic.claude-opus-4-1-20250805-v1:0', '2027-01-08'],
    ['writer.palmyra-x4-v1:0', '2027-03-09'],
    ['writer.palmyra-x5-v1:0', '2027-03-21'],
    [
      'deepseek.r1-v1:0 deepseek.v3-v1:0 google.gemma-3-12b-it google.gemma-3-27b-it google.gemma-3-4b-it meta.llama3-70b-instruct-v1:0 meta.llama3-8b-instruct-v1:0 meta.llama3-1-70b-instruct-v1:0 ' +
        'meta.llama3-1-8b-instruct-v1:0 meta.llama3-3-70b-instruct-v1:0 meta.llama4-maverick-17b-instruct-v1:0 meta.llama4-scout-17b-instruct-v1:0 minimax.minimax-m2 minimax.minimax-m2.1 ' +
        'mistral.devstral-2-123b mistral.mistral-7b-instruct-v0:2 mistral.mixtral-8x7b-instruct-v0:1 mistral.voxtral-mini-3b-2507 mistral.voxtral-small-24b-2507 moonshot.kimi-k2-thinking ' +
        'nvidia.nemotron-nano-12b-v2 nvidia.nemotron-nano-9b-v2 qwen.qwen3-coder-30b-a3b-v1:0 qwen.qwen3-coder-480b-a35b-v1:0 zai.glm-4.7 zai.glm-4.7-flash',
      '2027-03-30',
    ],
    ['anthropic.claude-sonnet-4-5-20250929-v1:0', '2027-04-08'],
    ['anthropic.claude-opus-4-5-20251101-v1:0', '2027-05-23'],
  ],
}

/** Gemini, and Claude at Google by its name there without the version behind the @. */
const VERTEX: Page = {
  page: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions',
  ends: [
    ['gemini-2.0-flash gemini-2.0-flash-001 gemini-2.0-flash-lite gemini-2.0-flash-lite-001', '2026-06-01', 'gemini-3.5-flash-lite'],
    ['gemini-2.5-pro', '2026-10-20', 'gemini-3.8-flash'],
    ['gemini-2.5-flash gemini-2.5-flash-lite', '2026-10-20', 'gemini-3.5-flash-lite'],
    ['gemini-3.6-flash gemini-3.7-flash', '2027-01-28', 'gemini-4-hydrogen'],
  ],
  notBefore: [
    ['gemini-3.1-flash-lite', '2027-05-07'],
    ['gemini-3.5-flash', '2027-05-19'],
    ['gemini-3.5-flash-lite', '2027-07-21'],
    ['gemini-3.8-flash', '2027-09-02'],
    ['gemini-4-argon', '2027-10-13'],
  ],
}
const CLAUDE_ON_VERTEX: Page = {
  page: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/partner-models',
  ends: [
    ['claude-3-opus', '2025-08-01'],
    ['claude-3-5-sonnet claude-3-5-sonnet-v2', '2026-02-19'],
    ['claude-3-7-sonnet', '2026-05-11'],
    ['claude-3-5-haiku', '2026-07-05'],
    ['claude-3-haiku', '2026-08-23'],
    ['claude-sonnet-4-5', '2026-12-08', 'claude-sonnet-4-6'],
    ['claude-opus-4-5', '2027-01-22'],
  ],
}

const PAGES = [ANTHROPIC, OPENAI, AZURE, BEDROCK, VERTEX, CLAUDE_ON_VERTEX, ...Object.values(MAKER_ENDS)]
/** The pages from which the days come, for the guide and for whoever reads them again. */
export const END_OF_LIFE_PAGES: readonly string[] = PAGES.map(({ page }) => page)

const byName = new Map(PAGES.map((page) => {
  const read = (rows: readonly Row[], isFixed: boolean) => rows.flatMap(([names, day, instead = null]) => names.split(' ').map((name): [string, EndOfModel] => [name, { day, isFixed, instead }]))
  return [page, new Map([...read(page.notBefore ?? [], false), ...read(page.ends, true)])]
}))

/** The regions of the profiles of Amazon Bedrock that send a request on: `eu.anthropic…` answers somewhere in the EU, and `global.` anywhere. */
const PROFILE = /^(global|us-gov|us|eu|apac|jp|au|ca|in)\.(?=[a-z0-9-]+\.)/
export const profileOf = (model: string): string | null => PROFILE.exec(model)?.[1] ?? null

function pageFor(connection: WritingConnection, name: string): { page: Page; name: string } | null {
  switch (connection.kind) {
    case 'anthropic':
      return { page: ANTHROPIC, name }
    case 'azure-openai':
      return { page: isClaude(connection, name) ? ANTHROPIC : AZURE, name: name.toLowerCase() }
    case 'amazon-bedrock':
      return { page: BEDROCK, name: name.replace(PROFILE, '') }
    case 'google-vertex': {
      const { form, name: bare } = vertexModel(name)
      return form === 'gemini' ? { page: VERTEX, name: bare } : form === 'messages' ? { page: CLAUDE_ON_VERTEX, name: bare.replace(/@.*$/, '') } : null
    }
    case 'google-gemini':
    case 'openai-compatible': {
      const maker = makerFor(connection)
      const page = maker === 'openai' ? OPENAI : maker === null ? undefined : MAKER_ENDS[maker]
      return page === undefined ? null : { page, name }
    }
  }
}

/** The addresses of OpenAI that keep a request in a region, such as `eu.api.openai.com` (https://developers.openai.com/api/docs/guides/data-residency). */
const OPENAI_REGION = /^[a-z]{2}\.api\.openai\.com$/
/** The address that says who the vendor is: a region of OpenAI has the models of OpenAI. */
export const vendorHost = (host: string | null): string | null => (host !== null && OPENAI_REGION.test(host) ? 'api.openai.com' : host)

/** When this model ends. `name`: the name of its vendor, and not of a deployment. Null: its vendor has said nothing, or nobody has read it here. */
export function endOfModel(connection: ConnectionSettings, name: string): EndOfModel | null {
  if (connection.kind === 'on-this-machine') return null
  // its own list has the day beside each model
  const ends = makerFor(connection) === 'openrouter' ? modelOfMaker('openrouter', name)?.ends : undefined
  if (ends !== undefined) return { day: ends, isFixed: true, instead: null }
  const place = pageFor(connection, name)
  return (place && byName.get(place.page)!.get(place.name)) ?? null
}

/** So many days before, the pages and the operators hear that a model in use comes to its end: another one has to pass its tests first. */
export const MODEL_END_NOTICE_DAYS = 90
export type StateOfEnd = 'over' | 'soon' | 'later'

/** `today`: where the area is, such as `2026-12-29`. Null: nothing is known. A day until which a vendor only promised a model says nothing when it is over. */
export function stateOfEnd(end: EndOfModel | null, today: string): StateOfEnd | null {
  if (!end || (!end.isFixed && end.day < today)) return null
  if (!end.isFixed) return 'later'
  if (end.day < today) return 'over'
  return Date.parse(end.day) - Date.parse(today) <= MODEL_END_NOTICE_DAYS * 86_400_000 ? 'soon' : 'later'
}
