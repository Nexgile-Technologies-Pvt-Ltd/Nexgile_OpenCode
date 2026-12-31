/** The form for a connection to models on the page "Models" beside what the Runtime takes (MDL-1, #2029): the page knows every way that an area can save, and nothing else. */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { areaConnection, keysIn, ofArea, partsToGive, writtenOf } from '../../packages/agent-runtime/src/models/index.ts'
import { wayInto } from '../../apps/agent-runtime/src/model-connections.ts'
import { MAKER_IDS, makerOf } from '../../packages/agent-spec/src/model-makers/index.ts'
import { type Draft, draftOf, fieldsOf, makerOfDraft, partsOf, type Provider, PROVIDERS, usualAddress, valueOf, WAYS, YES } from '../../apps/agent-console/src/models/provider.ts'

const PLACES: Record<Provider, Draft['fields']> = {
  'azure-openai': { address: 'https://my-resource.openai.azure.com' },
  'google-vertex': { project: 'acme-agents', location: 'europe-west4' },
  'amazon-bedrock': { region: 'eu-central-1' },
  anthropic: {},
  'openai-compatible': { address: 'https://models.example.com/v1' },
  'google-gemini': {},
}
const CLIENT = { tenant: 'tenant-1', clientId: 'client-1' }
/** The makers that are ready to choose need nothing but a key (BLD-1). */
const ofMakers: Draft[] = MAKER_IDS.filter((maker) => makerOf(maker).kind === 'openai-compatible').map((maker) => ({ kind: 'openai-compatible', way: 'key', maker, fields: {} }))
const drafts: Draft[] = PROVIDERS.flatMap((kind) =>
  WAYS[kind].flatMap((way): Draft[] => {
    const plain = { kind, way, fields: { ...PLACES[kind], ...(kind === 'azure-openai' && way === 'client' && CLIENT) } }
    const more = (fields: Draft['fields']): Draft => ({ ...plain, fields: { ...plain.fields, ...fields } })
    if (kind === 'azure-openai' && way === 'client') return [plain, more({ proof: 'certificate' }), more({ proof: 'certificate', isLocked: YES })]
    if (kind === 'azure-openai' && way === 'machine') return [plain, more({ identity: 'client-1' })]
    return kind === 'amazon-bedrock' && way === 'client' ? [plain, more({ isTemporary: YES })] : [plain]
  }),
).concat(ofMakers)

describe('a form of the page', () => {
  for (const draft of drafts) {
    test(`${draft.maker ?? draft.kind}, ${draft.way} ${Object.keys(draft.fields).join(' ')}: the Runtime takes it, asks for the same secrets, and gives it back as it was`, () => {
      const connection = ofArea(areaConnection.parse(valueOf(draft)), 'finance', 'one')
      expect(partsToGive(connection)).toEqual(partsOf(draft))
      expect(keysIn(connection)).toHaveLength(partsOf(draft).length)
      expect(wayInto(connection)).toBe(draft.way)
      const { address, ...again } = draftOf(writtenOf(connection)).fields
      expect(again).toEqual(Object.fromEntries(Object.entries(draft.fields).filter(([name]) => name !== 'address')))
      // the Runtime writes the usual address of Anthropic, and the form shows it. That of a maker is the usual one of the form too, so the field stays empty
      expect(address).toBe(draft.kind === 'anthropic' ? 'https://api.anthropic.com' : draft.fields.address)
      const maker = makerOfDraft(draft)
      if (maker) expect([draftOf(writtenOf(connection)).maker, 'address' in connection && connection.address]).toEqual([draft.maker, usualAddress(maker)])
    })
  }

  test('with every other field filled in is taken too', () => {
    const SAMPLES: Draft['fields'] = { address: 'https://private.example.com', labels: 'eu, no-training', api: 'chat', apiVersion: '2025-04-01-preview', signInAddress: 'https://login.microsoftonline.us', audience: 'https://cognitiveservices.azure.us', firstAnswerWithin: '30', nextPieceWithin: '3600' }
    for (const draft of drafts) {
      for (const [name, sample] of Object.entries(SAMPLES)) {
        const filled = { ...draft, fields: { ...draft.fields, [name]: sample } }
        if (!fieldsOf(filled).some((one) => one.name === name)) continue
        const value = areaConnection.safeParse(valueOf(filled))
        expect([draft.kind, draft.way, name, value.error?.issues ?? null]).toEqual([draft.kind, draft.way, name, null])
        expect(JSON.stringify(value.data)).toContain(name === 'labels' ? 'no-training' : sample)
      }
    }
  })
})

test('there is a field for each value that an area can save', () => {
  /** `tokenFile` is a file of the machine and `folder` its model, which only the settings file names. */
  const IN_THE_FILE_ALONE = ['tokenFile']
  const [inner] = [areaConnection as unknown as { _zod: { def: { options: z.ZodType[] } } }]
  for (const option of inner._zod.def.options) {
    const { properties } = z.toJSONSchema(option, { io: 'input', unrepresentable: 'any' }) as { properties: Record<string, { const?: string; anyOf?: Array<{ properties?: object }> }> }
    const kind = properties.kind!.const!
    if (kind === 'on-this-machine') continue
    const ofKind = drafts.filter((draft) => draft.kind === kind)
    const known = new Set<string>(ofKind.flatMap((draft) => [...fieldsOf(draft), ...fieldsOf({ ...draft, fields: { ...draft.fields, api: '' } })].map(({ name }) => name)))
    for (const draft of ofKind) for (const part of [...partsOf(draft), ...(draft.maker ? ['maker'] : [])]) known.add(part)
    const wanted = Object.entries(properties).flatMap(([name, { anyOf }]) => (name === 'kind' ? [] : name === 'access' ? (anyOf ?? []).flatMap((one) => Object.keys(one.properties ?? {})) : name === 'key' ? [] : [name]))
    expect([kind, wanted.filter((name) => !known.has(name) && !IN_THE_FILE_ALONE.includes(name))]).toEqual([kind, []])
  }
})
