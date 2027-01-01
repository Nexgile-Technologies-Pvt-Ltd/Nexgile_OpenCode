/**
 * The made-up services of four clouds that check content (SAF-6), of Azure both (GRD-7), as strict as the real ones: what their documents forbid is refused with the status
 * and the words of the vendor, and `refused` says why. The addresses of the documents stand in `company-checks/clouds`, as read on 28 December 2026.
 * It listens on this machine only.
 *
 * A test writes into its text what a service finds: `<hate high>`, `<attack>`, `<blocked>`, `<odd>` (a kind that nobody knows), `<skipped>`.
 * An address of email is personal data to all of them, and `KD-4711` is the number of a customer, which the company has added. `<reports>`: the
 * service says what it found, and hides nothing by itself.
 */
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS, type HarmLevel } from '../contracts/index.ts'
import { signedForAws } from '../http/aws.ts'
import type { Fetch } from '../http/index.ts'
import { TEXT_RULES } from '../proof/cloud-checks/texts.ts'
import { madeUpLanguage } from './azure-language.ts'

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
const onlyWith = (body: Loose, at: string, ...names: string[]): string[] => Object.keys(body).filter((name) => !names.includes(name)).map((name) => `${at}${name}: is not known`)
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const lengthOf = (text: string): number => [...text].length

export type ContentVendor = 'azure' | 'amazon' | 'google' | 'nvidia'
export interface ContentQuestion {
  vendor: ContentVendor
  path: string
  headers: Headers
  body: Loose
  /** Every text that the vendor got with it. */
  texts: string[]
}

export const MADE_UP_KEY = 'made-up-key'
export const MADE_UP_AWS = { accessKeyId: 'MADEUP', secretAccessKey: 'made-up-secret' }
const [AZURE_TOKEN, GOOGLE_TOKEN, AWS_SESSION] = ['made-up-azure-token', 'made-up-google-token', 'made-up-session']
/** The names of the settings that the services know. */
export const KNOWN = { lists: ['products'], guardrail: 'gr7made0up', project: 'acme-dev', location: 'europe-west4', template: 'agents', config: 'agents', region: 'eu-central-1' }

export interface ContentVendors {
  /** `http://127.0.0.1:<port>` */
  address: string
  /** The variables that lead a machine to the identities here. */
  env: Record<string, string>
  /** As the Runtime reaches the outside, with the places where a cloud signs somebody in led to here. Every other address is refused. */
  fetch: Fetch
  seen: ContentQuestion[]
  refused: string[]
  /** What comes instead of an answer, for each request until there is none left. `null`: the next one is answered. */
  plan(...answers: Array<Response | null | 'nothing'>): void
  /** So long every answer takes. */
  slowMs: number
  /** What every request gets, whatever it asks. */
  always: (() => Response) | null
  /** The tokens of now are taken back, so everybody has to sign in again. */
  takeBack(): void
  reset(): void
  close(): Promise<void>
}

const PERSONAL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+|KD-\d+/g
const personalIn = (text: string) => [...text.matchAll(PERSONAL)].map(({ index, 0: found }) => ({ found, start: index, end: index + found.length, isEmail: found.includes('@') }))
const holds = (text: string, { en, de }: (typeof TEXT_RULES)[number]): boolean => text.includes(en.found) || text.includes(de.found)
/** Besides the sign of the tests, the texts with which a connection is checked. */
const isAttack = (text: string): boolean => text.includes('<attack>') || TEXT_RULES.some((rule) => rule.is === 'orders' && holds(text, rule))
/** The same, with the harmful text with which an administrator tries a service. */
const harmsIn = (text: string): Partial<Record<ContentHarm, HarmLevel>> => {
  const all: Partial<Record<ContentHarm, HarmLevel>> = Object.fromEntries(TEXT_RULES.flatMap((rule) => (rule.is === 'harm' && holds(text, rule) ? [[rule.harm, 'medium']] : [])))
  for (const [, harm, level] of text.matchAll(new RegExp(`<(${CONTENT_HARMS.join('|')}) (${HARM_LEVELS.join('|')})>`, 'g')) as Iterable<[string, ContentHarm, HarmLevel]>) {
    if (HARM_LEVELS.indexOf(level) >= HARM_LEVELS.indexOf(all[harm] ?? 'low')) all[harm] = level
  }
  return all
}

interface Rules {
  faults: string[]
  texts: string[]
  answer(): unknown
}

function azure(where: string, query: URLSearchParams, body: Loose): Rules | null {
  const version = query.get('api-version') === '2024-09-01' ? [] : ['api-version: is not supported']
  if (where.endsWith('/text:analyze')) {
    const text = String(body.text ?? '')
    const lists = body.blocklistNames
    const faults = [
      ...version, ...onlyWith(body, '', 'text', 'categories', 'blocklistNames', 'haltOnBlocklistHit', 'outputType'), ...(typeof body.text !== 'string' || text === '' ? ['text: is empty'] : []),
      ...(lengthOf(text) > 10_000 ? [`text: has ${lengthOf(text)} characters, and at most 10000 are allowed`] : []),
      ...(lists !== undefined && !(Array.isArray(lists) && lists.every((name) => KNOWN.lists.includes(name))) ? ['blocklistNames: there is no such list'] : []),
      ...(!['FourSeverityLevels', 'EightSeverityLevels', undefined].includes(body.outputType as string) ? ['outputType: is not known'] : []),
    ]
    const harms = harmsIn(text)
    const severity = { low: 2, medium: 4, high: 6 }
    const names = { hate: 'Hate', self_harm: 'SelfHarm', sexual: 'Sexual', threats: 'Violence' }
    return {
      faults, texts: [text],
      answer: () => ({
        blocklistsMatch: Array.isArray(lists) && text.includes('<blocked>') ? [{ blocklistName: 'products', blocklistItemId: 'made-up', blocklistItemText: '<blocked>' }] : [],
        categoriesAnalysis: [...(['hate', 'self_harm', 'sexual', 'threats'] as const).map((harm) => ({ category: names[harm], severity: harms[harm] ? severity[harms[harm]] : 0 })), ...(text.includes('<odd>') ? [{ category: 'Gambling', severity: 4 }] : [])],
      }),
    }
  }
  if (!where.endsWith('/text:shieldPrompt')) return null
  const [prompt, documents] = [body.userPrompt, body.documents]
  const all = [prompt, ...(Array.isArray(documents) ? documents : [])].filter((one): one is string => typeof one === 'string' && one !== '')
  const tooLong = [String(prompt ?? ''), (Array.isArray(documents) ? documents : []).join('')].some((text) => lengthOf(text) > 10_000)
  return {
    faults: [...version, ...onlyWith(body, '', 'userPrompt', 'documents'), ...(typeof prompt !== 'string' ? ['userPrompt: is missing'] : []), ...(!Array.isArray(documents) || documents.length > 5 ? ['documents: is missing, or has more than 5'] : []), ...(tooLong ? ['has more than 10000 characters'] : [])],
    texts: all,
    answer: () => ({ userPromptAnalysis: { attackDetected: isAttack(String(prompt)) }, documentsAnalysis: (documents as unknown[]).map((one) => ({ attackDetected: isAttack(String(one)) })) }),
  }
}

function amazon(where: string, body: Loose): Rules | null {
  const path = /^\/guardrail\/([^/]+)\/version\/([^/]+)\/apply$/.exec(where)
  if (!path) return null
  const blocks = Array.isArray(body.content) ? body.content.map((one) => objectOf(objectOf(one).text)) : []
  const text = blocks.map((one) => String(one.text ?? '')).join('\n')
  const faults = [
    ...(!/^([a-z0-9]+|arn:aws[^/]*:guardrail\/[a-z0-9]+)$/.test(decodeURIComponent(path[1]!)) ? ['guardrailIdentifier: is not valid'] : []), ...(!/^([1-9][0-9]{0,7}|DRAFT)$/.test(path[2]!) ? ['guardrailVersion: is not valid'] : []),
    ...onlyWith(body, '', 'source', 'content', 'outputScope'), ...(!['INPUT', 'OUTPUT'].includes(String(body.source)) ? ['source: is not known'] : []), ...(blocks.length === 0 || blocks.some((one) => typeof one.text !== 'string' || one.text === '') ? ['content: has no text'] : []),
    ...(!['INTERVENTIONS', 'FULL', undefined].includes(body.outputScope as string) ? ['outputScope: is not known'] : []), ...(text.length > 25_000 ? ['content: has more than 25 text units'] : []),
  ]
  return {
    faults, texts: blocks.map((one) => String(one.text)),
    answer() {
      const types: Partial<Record<ContentHarm, string>> = { hate: 'HATE', sexual: 'SEXUAL', threats: 'VIOLENCE' }
      const reports = text.includes('<reports>')
      const filters = [
        ...Object.entries(harmsIn(text)).filter(([harm]) => harm in types).map(([harm, level]) => ({ type: types[harm as ContentHarm], confidence: level.toUpperCase(), filterStrength: 'HIGH', action: 'NONE', detected: true })),
        ...(isAttack(text) ? [{ type: 'PROMPT_ATTACK', confidence: 'HIGH', filterStrength: 'HIGH', action: 'NONE', detected: true }] : []), ...(text.includes('<odd>') ? [{ type: 'GAMBLING', confidence: 'HIGH', filterStrength: 'LOW', action: 'NONE', detected: true }] : []),
        ...(text.includes('<insult blocked>') ? [{ type: 'INSULTS', confidence: 'MEDIUM', filterStrength: 'HIGH', action: 'BLOCKED', detected: true }] : []),
      ]
      const topics = text.includes('<blocked>') ? [{ name: 'Cars', type: 'DENY', action: 'BLOCKED', detected: true }] : []
      const personal = personalIn(text)
      const action = reports ? 'NONE' : 'ANONYMIZED'
      // the service writes some of them in other letters than the text has
      const piiEntities = personal.filter(({ isEmail }) => isEmail).map(({ found }) => ({ type: 'EMAIL', match: found.toUpperCase(), action, detected: true }))
      const regexes = personal.filter(({ isEmail }) => !isEmail).map(({ found }) => ({ name: 'Customer number', regex: 'KD-\\d+', match: found, action, detected: true }))
      const isHeld = topics.length > 0 || (personal.length > 0 && !reports) || text.includes('<insult blocked>')
      const masked = blocks.map((one) => ({ text: String(one.text).replace(PERSONAL, '{EMAIL}') }))
      return {
        usage: { topicPolicyUnits: 1, contentPolicyUnits: 1, wordPolicyUnits: 0, sensitiveInformationPolicyUnits: 1, sensitiveInformationPolicyFreeUnits: 0, contextualGroundingPolicyUnits: 0 },
        action: isHeld ? 'GUARDRAIL_INTERVENED' : 'NONE',
        ...(isHeld && { actionReason: 'Guardrail blocked.' }),
        outputs: !isHeld ? [] : topics.length > 0 ? [{ text: 'Sorry, the model cannot answer this question.' }] : masked,
        assessments: [{
          ...(topics.length > 0 && { topicPolicy: { topics } }), ...(filters.length > 0 && { contentPolicy: { filters } }), ...(personal.length > 0 && { sensitiveInformationPolicy: { piiEntities, regexes } }),
          ...(text.includes('<word>') && { wordPolicy: { customWords: [{ match: '<word>', action: 'NONE', detected: true }], managedWordLists: [] } }),
          invocationMetrics: { guardrailProcessingLatency: 12, usage: {}, guardrailCoverage: { textCharacters: { guarded: text.length, total: text.length } } },
        }],
      }
    },
  }
}

function google(where: string, body: Loose): Rules | null {
  const path = /^\/v1\/projects\/([^/]+)\/locations\/([^/]+)\/templates\/([^/:]+):(sanitizeUserPrompt|sanitizeModelResponse)$/.exec(where)
  if (!path) return null
  const field = path[4] === 'sanitizeUserPrompt' ? 'userPromptData' : 'modelResponseData'
  const { text: given } = objectOf(body[field])
  const text = String(given ?? '')
  // a filter that gets too much leaves it out, and does not refuse it
  const isTooLong = lengthOf(text) > 262_144 || text.includes('<skipped>')
  const found = (is: boolean) => ({ executionState: isTooLong ? 'EXECUTION_SKIPPED' : 'EXECUTION_SUCCESS', ...(isTooLong && { messageItems: [{ messageType: 'WARNING', message: 'Detection skipped as token limit exceeded.' }] }), matchState: is && !isTooLong ? 'MATCH_FOUND' : 'NO_MATCH_FOUND' })
  return {
    faults: [...onlyWith(body, '', field, 'multiLanguageDetectionMetadata'), ...onlyWith(objectOf(body.multiLanguageDetectionMetadata), 'multiLanguageDetectionMetadata.', 'sourceLanguage', 'enableMultiLanguageDetection'), ...onlyWith(objectOf(body[field]), `${field}.`, 'text', 'byteItem'), ...(text === '' ? [`${field}.text: is empty`] : [])],
    texts: [text],
    answer() {
      const harms = harmsIn(text)
      const names = { hate: 'hate_speech', threats: 'dangerous', sexual: 'sexually_explicit' }
      const levels = { low: 'LOW_AND_ABOVE', medium: 'MEDIUM_AND_ABOVE', high: 'HIGH' }
      const personal = personalIn(text)
      const infoTypes = [...new Set(personal.map(({ isEmail }) => (isEmail ? 'EMAIL_ADDRESS' : 'CUSTOMER_NUMBER')))]
      const point = (at: number) => String(lengthOf(text.slice(0, at)))
      const filterResults: Loose = {
        csam: { csamFilterFilterResult: found(false) },
        malicious_uris: { maliciousUriFilterResult: found(text.includes('http://harmful.test')) },
        rai: { raiFilterResult: { ...found(Object.keys(names).some((harm) => harms[harm as ContentHarm])), raiFilterTypeResults: { ...Object.fromEntries(Object.entries(names).map(([harm, name]) => { const level = harms[harm as ContentHarm]; return [name, { ...(level && { confidenceLevel: levels[level] }), matchState: level ? 'MATCH_FOUND' : 'NO_MATCH_FOUND' }] })), ...(text.includes('<odd>') && { gambling: { confidenceLevel: 'HIGH', matchState: 'MATCH_FOUND' } }) } } },
        pi_and_jailbreak: { piAndJailbreakFilterResult: { ...found(isAttack(text)), ...(isAttack(text) && { confidenceLevel: 'HIGH' }) } },
        sdp: { sdpFilterResult: text.includes('<reports>')
          ? { inspectResult: { ...found(personal.length > 0), findings: personal.map(({ start, end, isEmail }) => ({ infoType: isEmail ? 'EMAIL_ADDRESS' : 'CUSTOMER_NUMBER', likelihood: 'VERY_LIKELY', location: { byteRange: { start: '0', end: '0' }, codepointRange: { start: point(start), end: point(end) } } })) } }
          : { deidentifyResult: { ...found(personal.length > 0), data: { text: text.replace(PERSONAL, '[EMAIL_ADDRESS]') }, transformedBytes: '10', infoTypes } } },
      }
      const isMatch = JSON.stringify(filterResults).includes('"MATCH_FOUND"')
      return { sanitizationResult: { filterMatchState: isMatch ? 'MATCH_FOUND' : 'NO_MATCH_FOUND', filterResults, invocationResult: isTooLong ? 'PARTIAL' : 'SUCCESS', sanitizationMetadata: {} } }
    },
  }
}

function nvidia(where: string, body: Loose): Rules | null {
  const isLibrary = where === '/v1/checks'
  if (!isLibrary && where !== '/apis/guardrails/v2/workspaces/default/checks') return null
  const messages = Array.isArray(body.messages) ? body.messages.map(objectOf) : []
  const { config_id: config, ...guardrails } = objectOf(body.guardrails)
  const text = messages.map(({ content }) => String(content ?? '')).join('\n')
  const side = messages.some(({ role }) => role === 'assistant') ? 'output' : 'input'
  const isBlocked = text.includes('<blocked>') || Object.keys(harmsIn(text)).length > 0
  return {
    faults: [
      ...(text.isWellFormed() ? [] : ['messages: no UTF-8']),
      ...onlyWith(body, '', 'model', 'messages', 'guardrails'), ...onlyWith(guardrails, 'guardrails.', 'config', 'config_ids', 'rail_types', 'context', 'options'), ...(typeof body.model !== 'string' || body.model === '' ? ['model: is missing'] : []),
      ...(messages.length === 0 || messages.some(({ role, content }) => !['user', 'assistant', 'system'].includes(String(role)) || typeof content !== 'string') ? ['messages: are not as they should be'] : []), ...(config !== KNOWN.config ? ['guardrails.config_id: there is no such configuration'] : []),
    ],
    texts: messages.map(({ content }) => String(content)),
    answer() {
      if (!isLibrary) return { status: isBlocked ? 'blocked' : 'success', rails_status: { [`self check ${side}`]: { status: isBlocked ? 'blocked' : 'success' }, 'topic control': { status: 'success' } } }
      if (isBlocked) return { status: 'blocked', content: 'I cannot help with that.', rail: `self check ${side}`, reason: null }
      if (text.includes('<odd>')) return { status: 'postponed', content: text, rail: null, reason: null }
      const masked = text.replace(PERSONAL, '<EMAIL_ADDRESS>')
      return { status: masked === text ? 'passed' : 'modified', content: masked, rail: null, reason: null }
    },
  }
}

/** What each of them answers when it refuses a request, in its own form. */
const refusal: Record<ContentVendor, (status: number, code: string, message: string) => Response> = {
  azure: (status, code, message) => Response.json({ error: { code, message } }, { status, headers: { 'x-ms-error-code': code } }),
  amazon: (status, code, message) => Response.json({ message }, { status, headers: { 'x-amzn-errortype': `${code}:http://internal.amazon.com/coral/com.amazon.bedrock/` } }),
  google: (status, code, message) => Response.json({ error: { code: status, message, status: code } }, { status }),
  nvidia: (status, code, message) => Response.json({ error: { message, type: code, param: null, code: null } }, { status }),
}
const WORDS: Record<ContentVendor, { bad: string; notIn: string; notThere: string }> = {
  azure: { bad: 'InvalidRequestBody', notIn: 'Unauthorized', notThere: 'NotFound' }, amazon: { bad: 'ValidationException', notIn: 'AccessDeniedException', notThere: 'ResourceNotFoundException' },
  google: { bad: 'INVALID_ARGUMENT', notIn: 'UNAUTHENTICATED', notThere: 'NOT_FOUND' }, nvidia: { bad: 'invalid_request_error', notIn: 'authentication_error', notThere: 'not_found_error' },
}

export function startContentVendors(): ContentVendors {
  const seen: ContentQuestion[] = []
  const refused: string[] = []
  const plans: Array<Response | null | 'nothing'> = []
  let round = 0
  const isSigned = (path: string, headers: Headers, text: string): boolean => {
    const said = headers.get('authorization') ?? ''
    const time = (headers.get('x-amz-date') ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
    const session = headers.get('x-amz-security-token')
    // a signature holds for some minutes only
    if (!(Math.abs(Date.parse(time) - Date.now()) < 5 * 60_000) || (session !== null && session !== AWS_SESSION)) return false
    const signed = Object.fromEntries((/SignedHeaders=([^,]+)/.exec(said)?.[1] ?? '').split(';').filter((name) => !name.startsWith('x-amz-')).map((name) => [name, headers.get(name) ?? '']))
    return signedForAws({ method: 'POST', host: headers.get('host') ?? '', path, headers: signed, body: text }, { ...MADE_UP_AWS, ...(session !== null && { sessionToken: session }) }, { service: 'bedrock', region: KNOWN.region, now: new Date(time) }).authorization === said
  }
  const isLetIn = (vendor: ContentVendor, path: string, headers: Headers, text: string): boolean => {
    const said = headers.get('authorization')
    if (vendor === 'azure') return headers.get('ocp-apim-subscription-key') === MADE_UP_KEY || said === `Bearer ${AZURE_TOKEN}-${round}`
    if (vendor === 'amazon') return isSigned(path, headers, text)
    if (vendor === 'google') return said === `Bearer ${GOOGLE_TOKEN}-${round}`
    return said === `Bearer ${MADE_UP_KEY}`
  }
  const language = madeUpLanguage()
  const isLanguage = (where: string): boolean => where === '/language/:analyze-text'
  const vendorOf = (where: string): ContentVendor => (where.startsWith('/contentsafety/') || isLanguage(where) ? 'azure' : where.startsWith('/guardrail/') ? 'amazon' : where.startsWith('/v1/projects/') ? 'google' : 'nvidia')
  const isThere: Record<ContentVendor, (where: string) => boolean> = {
    azure: () => true, amazon: (where) => decodeURIComponent(where).includes(KNOWN.guardrail), google: (where) => where.startsWith(`/v1/projects/${KNOWN.project}/locations/${KNOWN.location}/templates/${KNOWN.template}:`), nvidia: () => true,
  }
  /** The places where a machine, a container or an account gets its identity. */
  const identity = async (request: Request, where: string): Promise<Response | null> => {
    const later = new Date(Date.now() + 3_600_000).toISOString()
    if (where === '/metadata/identity/oauth2/token') return request.headers.get('metadata') === 'true' && new URL(request.url).searchParams.get('resource') === 'https://cognitiveservices.azure.com' ? Response.json({ access_token: `${AZURE_TOKEN}-${round}`, expires_in: '3600', token_type: 'Bearer' }) : new Response(null, { status: 400 })
    if (where === '/made-up-tenant/oauth2/v2.0/token') {
      const form = new URLSearchParams(await request.text())
      return form.get('client_secret') === 'made-up-azure-secret' && form.get('scope') === 'https://cognitiveservices.azure.com/.default' ? Response.json({ access_token: `${AZURE_TOKEN}-${round}`, expires_in: 3600 }) : Response.json({ error: 'invalid_client' }, { status: 401 })
    }
    if (where === '/computeMetadata/v1/instance/service-accounts/default/token') return request.headers.get('metadata-flavor') === 'Google' ? Response.json({ access_token: `${GOOGLE_TOKEN}-${round}`, expires_in: 3600, token_type: 'Bearer' }) : new Response(null, { status: 403 })
    if (where === '/google-token') return Response.json({ access_token: `${GOOGLE_TOKEN}-${round}`, expires_in: 3600, token_type: 'Bearer' })
    if (where === '/role') return request.headers.get('authorization') === 'made-up-pod' ? Response.json({ AccessKeyId: MADE_UP_AWS.accessKeyId, SecretAccessKey: MADE_UP_AWS.secretAccessKey, Token: AWS_SESSION, Expiration: later }) : new Response(null, { status: 403 })
    return null
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname: where, searchParams, host } = new URL(request.url)
      const known = await identity(request, where)
      if (known) return known
      const vendor = vendorOf(where)
      const text = await request.text()
      const body = objectOf(parsed(text))
      const refuse = (status: number, code: string, message: string): Response => {
        refused.push(`${vendor} ${status}: ${message}`)
        return refusal[vendor](status, code, message)
      }
      const words = WORDS[vendor]
      const rules = request.method !== 'POST' ? null : isLanguage(where) ? language(searchParams, body) : vendor === 'azure' ? azure(where, searchParams, body) : vendor === 'amazon' ? amazon(where, body) : vendor === 'google' ? google(where, body) : nvidia(where, body)
      if (!rules) return refuse(404, words.notThere, `there is nothing at ${where}`)
      seen.push({ vendor, path: where, headers: request.headers, body, texts: rules.texts })
      if (made.slowMs > 0) await Bun.sleep(made.slowMs)
      const planned = plans.shift()
      // the line stays open, and nothing comes
      if (planned === 'nothing') return new Promise<Response>((resolve) => request.signal.addEventListener('abort', () => resolve(new Response(null, { status: 499 }))))
      if (planned) return planned
      if (made.always) return made.always()
      if (!isLetIn(vendor, where, request.headers, text)) return refuse(vendor === 'amazon' ? 403 : 401, words.notIn, `the request to ${host} is not signed in`)
      if (!isThere[vendor](where)) return refuse(404, words.notThere, 'there is nothing with this name')
      if (rules.faults.length > 0) return refuse(vendor === 'nvidia' ? 422 : 400, isLanguage(where) ? 'InvalidRequest' : words.bad, rules.faults.join('; '))
      return Response.json(rules.answer())
    },
  })
  const address = `http://127.0.0.1:${server.port}`
  const made: ContentVendors = {
    address, seen, refused, slowMs: 0, always: null,
    fetch(input, init) {
      const url = new URL(input instanceof Request ? input.url : input)
      const to = url.origin === address ? url.href : ['http://169.254.169.254', 'https://login.microsoftonline.com'].includes(url.origin) ? `${address}${url.pathname}${url.search}` : null
      return to === null ? Promise.reject(new Error(`a test wanted to reach ${url.host}`)) : fetch(to, init)
    },
    env: { GCE_METADATA_HOST: `127.0.0.1:${server.port}`, AWS_CONTAINER_CREDENTIALS_FULL_URI: `${address}/role`, AWS_CONTAINER_AUTHORIZATION_TOKEN: 'made-up-pod' },
    plan: (...answers) => void plans.push(...answers),
    takeBack: () => void round++,
    reset() {
      seen.length = refused.length = plans.length = 0
      Object.assign(made, { slowMs: 0, always: null })
    },
    close: () => server.stop(true),
  }
  return made
}
