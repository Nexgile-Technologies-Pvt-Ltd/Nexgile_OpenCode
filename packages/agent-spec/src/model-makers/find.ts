/** Whose address it is, and where a text goes that is sent there. A name that somebody writes beside an address proves nothing: the host does. */
import { type AddressId, type Can, isMaker, MAKER_IDS, type MakerAddress, type MakerId, makerOf, MODEL_MAKERS } from './makers.ts'
import { DATA_PLACES, type DataPlace } from './places.ts'

const hostOf = (address: string): string | null => URL.parse(address)?.host.toLowerCase() ?? null

const HOSTS = new Map(MODEL_MAKERS.flatMap(({ id, addresses }) => addresses.flatMap((one) => (one.address === null ? [] : [[hostOf(one.address)!, { maker: id, address: one }] as const]))))
/** Other names of the same service, which still answer: the address before the new one, and the one of the maker's own interface. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  'api.x.ai': 'api.grok.com', 'api.together.xyz': 'api.together.ai', 'api.cohere.com': 'api.cohere.ai', 'api-inference.huggingface.co': 'router.huggingface.co',
}
/** The endpoints that somebody runs at Hugging Face: https://huggingface.co/docs/inference-endpoints/index. The region stands in the name. */
const OWN_ENDPOINT = /\.([a-z]{2,}-[a-z0-9-]+)\.(?:aws|gcp|azure)\.endpoints\.huggingface\.cloud$/
/** The regions of OpenAI that are not in the list for a form (https://developers.openai.com/api/docs/guides/data-residency). */
const OPENAI_REGION = /^([a-z]{2})\.api\.openai\.com$/

export interface FoundMaker {
  maker: MakerId
  id: AddressId
  places: readonly DataPlace[]
  /** Every model costs so many percent more there. */
  morePercent: number
}
const found = (maker: MakerId, { id, places, morePercent = 0 }: MakerAddress): FoundMaker => ({ maker, id, places, morePercent })

/** `us-east-1`, `eu-west-1`, `europe-west4`, `eastus`: only what the name says plainly. */
export function placeOfRegion(region: string): DataPlace {
  if (/^(us|northamerica-northeast3)(?![a-z])/.test(region) || /^(east|west|central|northcentral|southcentral|westcentral)us\d?$/.test(region)) return 'us'
  if (/^ca-|^northamerica-northeast[12]|^canada/.test(region)) return 'canada'
  // London and Zurich have names that begin like those of the Union
  if (/^eu-(west-2|central-2)$|^europe-west(2|6)$/.test(region)) return 'others'
  if (/^(eu|europe)(?![a-z])/.test(region)) return 'eu'
  return /^cn-/.test(region) ? 'china' : 'others'
}

/** The maker behind an address, or null: a server of one's own, or one that is not in the list. */
export function makerAt(address: string): FoundMaker | null {
  const host = hostOf(address)
  if (host === null) return null
  const known = HOSTS.get(OLD_NAMES[host] ?? host)
  if (known) return found(known.maker, known.address)
  const [, region] = OWN_ENDPOINT.exec(host) ?? []
  if (region !== undefined) return { maker: 'hugging-face', id: 'own', places: [placeOfRegion(region)], morePercent: 0 }
  return OPENAI_REGION.test(host) ? { maker: 'openai', id: 'hosted', places: [host.startsWith('ca.') ? 'canada' : 'others'], morePercent: 0 } : null
}

/** What the settings know of a connection beside its secrets. */
export interface WhereAsked {
  kind: string
  address?: string | undefined
  maker?: string | undefined
  region?: string | undefined
  location?: string | undefined
  /** What the settings file promises of it. Of an address that nobody knows, a label with the name of a place says where it is. */
  labels?: readonly string[] | undefined
}
/** The makers that are no entry of the list, by the kind of their connection. */
const OTHER_KINDS: Readonly<Record<string, string>> = { anthropic: 'anthropic', 'azure-openai': 'azure', 'amazon-bedrock': 'amazon-bedrock', 'google-vertex': 'google-vertex' }
export const OTHER_MAKER_IDS = ['anthropic', 'azure', 'amazon-bedrock', 'google-vertex'] as const
export type OtherMakerId = (typeof OTHER_MAKER_IDS)[number]
/** Whom a rule of an organisation can name. */
export const MAKERS_OF_RULES = [...MAKER_IDS, ...OTHER_MAKER_IDS] as const
export type MakerOfRules = MakerId | OtherMakerId
const OTHER_NAMES: Readonly<Record<OtherMakerId, string>> = { anthropic: 'Anthropic', azure: 'Microsoft Azure', 'amazon-bedrock': 'Amazon Bedrock', 'google-vertex': 'Google Vertex' }
export const nameOfMaker = (id: MakerOfRules): string => (isMaker(id) ? makerOf(id).name : OTHER_NAMES[id])

export interface WhoGets {
  /** Whose address it is. Null: nobody of the list. */
  maker: MakerOfRules | null
  /** Everybody of the list who can get the text there: this maker, and those to whom it may send the text on. */
  makers: readonly MakerOfRules[]
  places: readonly DataPlace[]
}
/**
 * Who gets what is sent over a connection, and in which parts of the world. The host says it; only for an address that nobody knows counts what somebody has
 * written beside it, and its place stays unknown.
 */
export function whoGets(connection: WhereAsked, model = ''): WhoGets {
  const { maker, places, sendsOn } = byAddress(connection, model)
  const said = DATA_PLACES.filter((place) => place !== 'unknown' && connection.labels?.includes(place))
  const behind = !sendsOn ? [] : maker === 'openrouter' ? behindOpenRouter(model) : maker === 'hugging-face' ? behindHuggingFace(model) : []
  return { maker, makers: maker === null ? [] : [...new Set([maker, ...behind])], places: places.includes('unknown') && said.length > 0 ? said : places }
}

/** What the rules of an organisation say about makers and places (`models` in them). */
export interface PlacesForbidden {
  notFrom?: readonly MakerOfRules[] | undefined
  notIn?: readonly DataPlace[] | undefined
}
/** The makers and the places that a rule forbids, of those that can get a text. Null: none of them. */
export function forbiddenOf({ notFrom, notIn }: PlacesForbidden, who: Pick<WhoGets, 'makers' | 'places'>): { makers: MakerOfRules[]; places: DataPlace[] } | null {
  const [makers, places] = [who.makers.filter((one) => notFrom?.includes(one)), who.places.filter((one) => notIn?.includes(one))]
  return makers.length + places.length === 0 ? null : { makers, places }
}

/** Those who answer for models that anybody may run. */
const HOSTS_OF_OPEN_MODELS = ['groq', 'together', 'nvidia-nim', 'azure', 'amazon-bedrock', 'google-vertex'] as const satisfies readonly MakerOfRules[]
/** Whose own models are asked at them or in a cloud, and nowhere else. What stands before the `/` of a name at OpenRouter says whose they are. */
const ONLY_AT: Readonly<Record<string, readonly MakerOfRules[]>> = {
  anthropic: ['anthropic', 'amazon-bedrock', 'google-vertex', 'azure'], openai: ['openai', 'azure', 'amazon-bedrock'], google: ['google-gemini', 'google-vertex'], 'x-ai': ['xai', 'azure', 'google-vertex', 'amazon-bedrock'],
  cohere: ['cohere', 'azure', 'amazon-bedrock'], amazon: ['amazon-bedrock'],
}
/** Models of these makers that anybody may run. */
const IS_OPEN = /^(openai\/gpt-oss|google\/gemma|x-ai\/grok-(1|2)\b)/
/** Who runs open models of their own too. */
const ALSO_AT: Readonly<Record<string, MakerOfRules>> = { deepseek: 'deepseek', mistralai: 'mistral', nvidia: 'nvidia-nim', google: 'google-gemini', openai: 'openai', 'x-ai': 'xai' }
/** OpenRouter chooses for each call who answers, and the name of the model does not say it: so these are all who can. */
function behindOpenRouter(model: string): readonly MakerOfRules[] {
  const [, of] = /^~?([a-z0-9-]+)\//.exec(model) ?? []
  const own = of === undefined ? undefined : ALSO_AT[of]
  // its own choice between all models, and names that say nothing
  if (of === undefined || of === 'openrouter') return MAKERS_OF_RULES
  return (IS_OPEN.test(model.replace(/^~/, '')) ? undefined : ONLY_AT[of]) ?? [...HOSTS_OF_OPEN_MODELS, ...(own ? [own] : [])]
}
/** With a name behind the model it is that provider alone (`openai/gpt-oss-120b:groq`), and else one of all. */
const AT_HUGGING_FACE = ['groq', 'together', 'cohere'] as const satisfies readonly MakerOfRules[]
function behindHuggingFace(model: string): readonly MakerOfRules[] {
  const [, who] = /:([a-z0-9-]+)$/.exec(model) ?? []
  return who === undefined || ['fastest', 'cheapest', 'preferred'].includes(who) ? AT_HUGGING_FACE : AT_HUGGING_FACE.filter((one) => one === who)
}

function byAddress({ kind, address, maker, region, location }: WhereAsked, model: string): Pick<WhoGets, 'maker' | 'places'> & { sendsOn?: boolean } {
  if (kind === 'on-this-machine') return { maker: null, places: [] }
  if (kind === 'openai-compatible' || kind === 'google-gemini') {
    const known = address === undefined ? null : makerAt(address)
    if (known) return { maker: known.maker, places: known.places, sendsOn: known.id === 'hosted' }
    // a program of the customer's in front of the maker: that one sends the text on as before
    return { maker: isMaker(maker) ? maker : kind === 'google-gemini' ? 'google-gemini' : null, places: ['unknown'], sendsOn: true }
  }
  const id = (OTHER_KINDS[kind] ?? null) as OtherMakerId | null
  if (kind === 'amazon-bedrock' && region !== undefined) return { maker: id, places: placesOfProfile(model) ?? [placeOfRegion(region)] }
  if (kind === 'google-vertex' && location !== undefined) return { maker: id, places: location === 'global' ? ['eu', 'us', 'others'] : [location === 'us' || location === 'eu' ? location : placeOfRegion(location)] }
  if (kind === 'anthropic' && address !== undefined && hostOf(address) === 'api.anthropic.com') return { maker: id, places: ['eu', 'us', 'others'] }
  return { maker: id, places: ['unknown'] }
}

/** A model in Amazon Bedrock with a profile before its name answers in any region of the profile. */
function placesOfProfile(model: string): readonly DataPlace[] | null {
  const [, profile] = /^(global|us-gov|us|eu|apac|jp|au|ca|in)\.(?=[a-z0-9-]+\.)/.exec(model) ?? []
  if (profile === undefined) return null
  return ({ global: ['eu', 'us', 'canada', 'others'], us: ['us'], 'us-gov': ['us'], eu: ['eu'], ca: ['canada', 'us'] } as Record<string, readonly DataPlace[]>)[profile] ?? ['others']
}

/** What is older than so many days may be wrong by now, and a page says so. */
export const OLD_AFTER_DAYS = 90
/** Both are days, such as `2026-12-31`. */
export const isOld = (day: string, today: string): boolean => (Date.parse(today) - Date.parse(day)) / 86_400_000 > OLD_AFTER_DAYS

/** What a maker can do with nearly every model, those with the same answer together: `Tools, text in pieces: yes`. */
export function groupsOf({ tools, pictures, pieces }: { tools: Can; pictures: Can; pieces: Can }): Array<{ what: Array<'tools' | 'pictures' | 'pieces'>; can: Can }> {
  const all = { tools, pictures, pieces }
  return [...Map.groupBy(['tools', 'pictures', 'pieces'] as const, (one) => all[one])].map(([can, what]) => ({ what, can }))
}
