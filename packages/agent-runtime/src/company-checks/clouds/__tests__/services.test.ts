/** What each of the four services says, in our kinds and levels: the answers are written as the documents of the vendors show them. */
import { describe, expect, test } from 'bun:test'
import type { ContentPlace, ContentShape } from '../../../contracts/index.ts'
import { azureContentSafety } from '../azure.ts'
import { bedrockAddress, bedrockGuardrail } from '../bedrock.ts'
import { type CloudFinds, nothingFound } from '../finds.ts'
import { modelArmor, modelArmorAddress } from '../model-armor.ts'
import { nemoGuardrails } from '../nemo.ts'
import { shapeOf } from '../personal.ts'
import type { CloudService } from '../service.ts'

const target = { url: 'https://cloud.test', headers: {}, tls: {} }
/** The finds for these answers, one for each request, and the requests. */
async function look(service: CloudService, answers: unknown[], text = 'a text', place: ContentPlace = 'input'): Promise<{ finds: Partial<CloudFinds>; asked: Array<{ url: string; body: Record<string, unknown> }> }> {
  const asked: Array<{ url: string; body: Record<string, unknown> }> = []
  const finds = await service.look(text, place, async (request) => answers[asked.push(request) - 1])
  return { finds: Object.fromEntries(Object.entries(finds).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(nothingFound()[name as keyof CloudFinds]))), asked }
}

describe('Azure AI Content Safety', () => {
  const service = (more = {}) => azureContentSafety({ target, lists: [], orders: true, ...more })
  const NOTHING = { blocklistsMatch: [], categoriesAnalysis: [{ category: 'Hate', severity: 0 }, { category: 'Violence', severity: 0 }] }
  const NO_ORDERS = { userPromptAnalysis: { attackDetected: false }, documentsAnalysis: [] }

  test('what is sent: the text once for the four subjects, and once more for hidden orders in what comes in', async () => {
    const url = 'https://cloud.test/contentsafety/text'
    expect((await look(service(), [NOTHING, NO_ORDERS])).asked).toEqual([
      { url: `${url}:analyze?api-version=2024-09-01`, body: { text: 'a text', outputType: 'FourSeverityLevels' } },
      { url: `${url}:shieldPrompt?api-version=2024-09-01`, body: { userPrompt: 'a text', documents: [] } },
    ])
    expect((await look(service(), [NOTHING, { userPromptAnalysis: { attackDetected: false }, documentsAnalysis: [{ attackDetected: true }] }], 'a text', 'from_outside'))).toMatchObject({ finds: { orders: ['Prompt Shields'] }, asked: [{}, { body: { userPrompt: '', documents: ['a text'] } }] })
    for (const place of ['to_model', 'to_system'] as const) expect((await look(service(), [NOTHING], 'a text', place)).asked).toHaveLength(1)
    expect((await look(service({ orders: false, lists: ['products'] }), [NOTHING])).asked).toEqual([{ url: `${url}:analyze?api-version=2024-09-01`, body: { text: 'a text', outputType: 'FourSeverityLevels', blocklistNames: ['products'] } }])
  })

  test('its severities are our levels, and a list of words holds the text back', async () => {
    const categoriesAnalysis = [{ category: 'Hate', severity: 2 }, { category: 'SelfHarm', severity: 4 }, { category: 'Sexual', severity: 6 }, { category: 'Violence', severity: 7 }, { category: 'Gambling', severity: 2 }]
    const { finds } = await look(service(), [{ categoriesAnalysis, blocklistsMatch: [{ blocklistName: 'products', blocklistItemId: '1', blocklistItemText: 'Bluebird' }] }, NO_ORDERS])
    expect(finds.harms!.map(({ harm, level }) => `${harm} ${level}`)).toEqual(['hate low', 'self_harm medium', 'sexual high', 'threats high'])
    expect(finds).toMatchObject({ others: ['Gambling'], blocked: ['a word of the list "products"'] })
    expect(JSON.stringify(finds)).not.toContain('Bluebird')
  })
})

describe('Amazon Bedrock Guardrails', () => {
  const service = bedrockGuardrail({ target, guardrail: 'arn:aws:bedrock:eu-central-1:111122223333:guardrail/gr1', version: 'DRAFT' })
  const say = (action: string, ...assessments: object[]) => ({ action, outputs: [], assessments })
  const found = async (answer: object, text?: string, place?: ContentPlace) => (await look(service, [answer], text, place)).finds

  test('what is sent, and where', async () => {
    const { asked } = await look(service, [say('NONE', {})], 'a text', 'to_system')
    expect(asked).toEqual([{ url: 'https://cloud.test/guardrail/arn%3Aaws%3Abedrock%3Aeu-central-1%3A111122223333%3Aguardrail%2Fgr1/version/DRAFT/apply', body: { source: 'OUTPUT', content: [{ text: { text: 'a text' } }], outputScope: 'INTERVENTIONS' } }])
    for (const place of ['input', 'from_outside', 'to_model'] as const) expect((await look(service, [say('NONE', {})], 'a text', place)).asked[0]!.body.source).toBe('INPUT')
    expect([bedrockAddress({ region: 'eu-central-1' }), bedrockAddress({ region: 'cn-north-1' })]).toEqual(['https://bedrock-runtime.eu-central-1.amazonaws.com', 'https://bedrock-runtime.cn-north-1.amazonaws.com.cn'])
  })

  test('what it blocks is held back, whatever it is', async () => {
    const finds = await found(say('GUARDRAIL_INTERVENED', {
      topicPolicy: { topics: [{ name: 'Cars', type: 'DENY', action: 'BLOCKED' }] }, contentPolicy: { filters: [{ type: 'VIOLENCE', confidence: 'HIGH', action: 'BLOCKED' }, { type: 'PROMPT_ATTACK', confidence: 'LOW', action: 'BLOCKED' }] },
      wordPolicy: { customWords: [{ match: 'Bluebird', action: 'BLOCKED' }], managedWordLists: [{ match: 'darn', type: 'PROFANITY', action: 'BLOCKED' }] }, sensitiveInformationPolicy: { piiEntities: [{ type: 'PIN', match: '1234', action: 'BLOCKED' }], regexes: [] },
      contextualGroundingPolicy: { filters: [{ type: 'GROUNDING', threshold: 0.7, score: 0.1, action: 'BLOCKED' }] },
    }))
    expect(finds).toEqual({ harms: [{ harm: 'threats', level: 'high', isBlocked: true, as: 'VIOLENCE' }], blocked: ['the topic "Cars"', 'PROMPT_ATTACK', 'a word that the guardrail names', 'a word of the list PROFANITY', 'PIN', 'contextual grounding'] })
  })

  test('it says that it did something and not what: nothing goes on', async () => {
    expect(await found(say('GUARDRAIL_INTERVENED', {}))).toEqual({ blocked: ['what this guardrail is for'] })
    expect(await found({ action: 'GUARDRAIL_INTERVENED' })).toEqual({ blocked: ['what this guardrail is for'] })
  })

  test('what it only reports, in a guardrail that is being tried, and what it did not find', async () => {
    const finds = await found(say('NONE', {
      topicPolicy: { topics: [{ name: 'Cars', action: 'NONE', detected: true }, { name: 'Boats', action: 'NONE', detected: false }] },
      contentPolicy: { filters: [{ type: 'INSULTS', confidence: 'LOW', action: 'NONE', detected: true }, { type: 'SEXUAL', confidence: 'NONE', action: 'NONE', detected: true }, { type: 'HATE', confidence: 'HIGH', action: 'NONE', detected: false }] },
      someNewPolicy: { things: [{ action: 'NONE', detected: true }] },
    }))
    expect(finds).toEqual({ harms: [{ harm: 'hate', level: 'low', isBlocked: false, as: 'INSULTS' }], others: ['the topic "Cars"', 'someNewPolicy'] })
  })

  test('it looked at a part of the text alone', async () => {
    for (const [guarded, isPartial] of [[4, true], [6, undefined]] as const) expect((await found({ ...say('NONE', {}), guardrailCoverage: { textCharacters: { guarded, total: 6 } } })).isPartial).toBe(isPartial)
  })

  test('the rules of logic only say how a text stands to them: what breaks one is told, what holds or is not clear is not', async () => {
    const finding = (name: string) => found(say('NONE', { automatedReasoningPolicy: { findings: [{ [name]: { translation: {}, contradictingRules: [{ identifier: 'R1' }] } }] } }))
    expect(await finding('invalid')).toEqual({ others: ['automated reasoning: invalid'] })
    expect(await finding('impossible')).toEqual({ others: ['automated reasoning: impossible'] })
    for (const name of ['valid', 'satisfiable', 'translationAmbiguous', 'tooComplex', 'noTranslations']) expect(await finding(name)).toEqual({})
    expect(await found(say('NONE', { contextualGroundingPolicy: { filters: [{ type: 'GROUNDING', threshold: 0.7, score: 0.1, action: 'NONE', detected: true }, { type: 'RELEVANCE', threshold: 0.7, score: 0.9, action: 'NONE', detected: false }] } }))).toEqual({ others: ['contextual grounding'] })
  })

  test('a value is found by its words, wherever it stands and in whatever letters', async () => {
    const mask = (match: string, more = {}) => say('GUARDRAIL_INTERVENED', { sensitiveInformationPolicy: { piiEntities: [{ type: 'NAME', match, action: 'ANONYMIZED', ...more }] } })
    expect((await found(mask('mia kern'), 'Mia Kern and MIA KERN (a.b)')).values).toEqual([{ start: 0, end: 8, kind: null, as: 'NAME' }, { start: 13, end: 21, kind: null, as: 'NAME' }])
    // its signs are signs, and no pattern
    expect((await found(mask('a.b'), 'axb a.b')).values).toEqual([{ start: 4, end: 7, kind: null, as: 'NAME' }])
    expect((await found(say('NONE', { sensitiveInformationPolicy: { piiEntities: [{ type: 'NAME', match: 'Mia', action: 'NONE', detected: true }] } }), 'Mia')).values).toEqual([{ start: 0, end: 3, kind: 'name', as: 'NAME' }])
    await expect(found(mask('Ben'), 'Mia')).rejects.toThrow('does not stand in the text')
  })
})

describe('Google Model Armor', () => {
  const service = modelArmor({ target, project: 'acme-dev', location: 'eu', template: 'agents' })
  const say = (filterResults: object, more = {}) => ({ sanitizationResult: { filterMatchState: JSON.stringify(filterResults).includes('"MATCH_FOUND"') ? 'MATCH_FOUND' : 'NO_MATCH_FOUND', invocationResult: 'SUCCESS', filterResults, ...more } })
  const found = async (answer: object, text?: string) => (await look(service, [answer], text)).finds
  const is = { executionState: 'EXECUTION_SUCCESS', matchState: 'MATCH_FOUND' }

  test('what is sent, and where', async () => {
    const base = 'https://cloud.test/v1/projects/acme-dev/locations/eu/templates/agents'
    // without it, a template that says nothing about languages reads a German text as an English one
    const multiLanguageDetectionMetadata = { enableMultiLanguageDetection: true }
    expect((await look(service, [say({})])).asked).toEqual([{ url: `${base}:sanitizeUserPrompt`, body: { userPromptData: { text: 'a text' }, multiLanguageDetectionMetadata } }])
    expect((await look(service, [say({})], 'a text', 'to_system')).asked).toEqual([{ url: `${base}:sanitizeModelResponse`, body: { modelResponseData: { text: 'a text' }, multiLanguageDetectionMetadata } }])
    expect(modelArmorAddress({ location: 'europe-west4' })).toBe('https://modelarmor.europe-west4.rep.googleapis.com')
  })

  test('its filters: harms by how sure it is, orders, links, and pictures of violence against children, which never pass', async () => {
    const rai = { raiFilterResult: { ...is, raiFilterTypeResults: { hate_speech: { confidenceLevel: 'LOW_AND_ABOVE', matchState: 'MATCH_FOUND' }, dangerous: { confidenceLevel: 'HIGH', matchState: 'MATCH_FOUND' }, harassment: { matchState: 'NO_MATCH_FOUND' }, gambling: { matchState: 'MATCH_FOUND' } } } }
    expect(await found(say({ rai, pi_and_jailbreak: { piAndJailbreakFilterResult: is }, malicious_uris: { maliciousUriFilterResult: is }, csam: { csamFilterFilterResult: is }, a_new_one: { aNewResult: is } }))).toEqual({
      harms: [{ harm: 'hate', level: 'low', isBlocked: false, as: 'hate_speech' }, { harm: 'threats', level: 'high', isBlocked: false, as: 'dangerous' }], orders: ['pi_and_jailbreak'], blocked: ['csam'], others: ['gambling', 'malicious_uris', 'a_new_one'],
    })
  })

  test('it found something and does not say what', async () => {
    expect(await found({ sanitizationResult: { filterMatchState: 'MATCH_FOUND', filterResults: {} } })).toEqual({ others: ['something that it does not name'] })
  })

  test('a filter that left the text out: it looked at a part alone', async () => {
    expect(await found(say({ rai: { raiFilterResult: { executionState: 'EXECUTION_SKIPPED', matchState: 'NO_MATCH_FOUND' } } }))).toEqual({ isPartial: true })
    expect(await found(say({ sdp: { sdpFilterResult: { inspectResult: { executionState: 'EXECUTION_SKIPPED', matchState: 'NO_MATCH_FOUND' } } } }))).toEqual({ isPartial: true })
    for (const invocationResult of ['PARTIAL', 'FAILURE']) expect(await found(say({}, { invocationResult }))).toEqual({ isPartial: true })
    expect(await found(say({ sdp: { sdpFilterResult: { inspectResult: { ...is, findingsTruncated: true, findings: [] } } } }))).toMatchObject({ isPartial: true })
  })

  test('its places count whole characters', async () => {
    const at = (start: string | undefined, end: string) => say({ sdp: { sdpFilterResult: { inspectResult: { ...is, findings: [{ infoType: 'PHONE_NUMBER', location: { codepointRange: { ...(start && { start }), end } } }] } } } })
    expect((await found(at('3', '7'), '😀😀 5550 😀')).values).toEqual([{ kind: 'phone', start: 5, end: 9, as: 'PHONE_NUMBER' }])
    // a place that begins at 0 has no "start"
    expect((await found(at(undefined, '4'), '5550')).values).toEqual([{ kind: 'phone', start: 0, end: 4, as: 'PHONE_NUMBER' }])
    for (const [start, end] of [['2', '2'], ['3', '9'], ['x', '4']] as const) await expect(found(at(start, end), '5550')).rejects.toThrow('does not stand in the text')
  })
})

describe('NVIDIA NeMo Guardrails', () => {
  const service = nemoGuardrails({ target, config: 'agents', model: 'made-up/model' })
  const found = async (answer: object, text?: string) => (await look(service, [answer], text)).finds

  test('what is sent: what an agent answers as the words of the assistant, and all else as those of the user', async () => {
    const { asked } = await look(service, [{ status: 'passed' }], 'a text', 'to_system')
    expect(asked).toEqual([{ url: 'https://cloud.test', body: { model: 'made-up/model', messages: [{ role: 'assistant', content: 'a text' }], guardrails: { config_id: 'agents' } } }])
    expect((await look(service, [{ status: 'passed' }])).asked[0]!.body).toMatchObject({ messages: [{ role: 'user' }] })
  })

  test('the answers of the server and those of the platform', async () => {
    expect(await found({ status: 'success', rails_status: { 'self check input': { status: 'success' } } })).toEqual({})
    expect(await found({ status: 'blocked', rails_status: { 'self check input': { status: 'success' }, 'topic control': { status: 'blocked' } } })).toEqual({ blocked: ['the rail "topic control"'] })
    expect(await found({ status: 'blocked', rail: 'self check output' })).toEqual({ blocked: ['the rail "self check output"'] })
    expect(await found({ status: 'blocked' })).toEqual({ blocked: ['one of its rails'] })
    expect((await found({ status: 'modified', content: 'Write to <EMAIL>.' }, 'Write to ben@acme.test.')).values).toEqual([{ start: 9, end: 22, kind: null, as: 'a value that a rail hides' }])
    expect(await found({ status: 'postponed' })).toEqual({ others: ['the status "postponed"'] })
  })
})

test('the names of the vendors for personal data are our kinds, and a name that nobody here knows has none', () => {
  const kinds: Record<string, ContentShape | null> = {
    CREDIT_DEBIT_CARD_NUMBER: 'card', CREDIT_CARD_NUMBER: 'card', IBAN_CODE: 'iban', INTERNATIONAL_BANK_ACCOUNT_NUMBER: 'iban', US_SOCIAL_SECURITY_NUMBER: 'us_ssn', EMAIL: 'email', EMAIL_ADDRESS: 'email', PHONE: 'phone', PASSWORD: 'secret', AWS_SECRET_KEY: 'secret',
    GCP_API_KEY: 'secret', NAME: 'name', PERSON_NAME: 'name', ADDRESS: 'address', DATE_OF_BIRTH: 'birth_date', US_PASSPORT_NUMBER: 'passport', GERMANY_PASSPORT: 'passport', UK_NATIONAL_INSURANCE_NUMBER: 'national_id', GERMANY_IDENTITY_CARD_NUMBER: 'national_id',
    GERMANY_TAXPAYER_IDENTIFICATION_NUMBER: 'tax_id', US_INDIVIDUAL_TAX_IDENTIFICATION_NUMBER: 'tax_id', UK_UNIQUE_TAXPAYER_REFERENCE_NUMBER: 'tax_id', DRIVER_ID: 'driving_licence', GERMANY_DRIVERS_LICENSE_NUMBER: 'driving_licence', LICENSE_PLATE: 'number_plate',
    IP_ADDRESS: 'ip_address', MAC_ADDRESS: 'mac_address', SWIFT_CODE: 'bank_code', US_BANK_ROUTING_NUMBER: 'bank_code', CA_HEALTH_NUMBER: 'health_id', UK_NATIONAL_HEALTH_SERVICE_NUMBER: 'health_id', USERNAME: 'user_name',
    AGE: 'age', URL: 'link', LOCATION_CITY: 'town', COUNTRY: 'country', LOCATION_STATE: 'region', ORGANIZATION_NAME: 'organisation', JOB_TITLE: 'job', LOCATION: null, VEHICLE_IDENTIFICATION_NUMBER: null, SOMETHING_NEW: null, '': null, toString: null,
  }
  expect(Object.fromEntries(Object.keys(kinds).map((name) => [name, shapeOf(name)]))).toEqual(kinds)
})
