import { describe, expect, test } from 'bun:test'
import { type Draft, draftOf, emptyDraft, isSameDraft, labelsIn, leadsElsewhere, newLabels, ownPartsOf, partsOf, placeOf, problemsOf, signsInOtherwise, valueOf, withNamed, YES } from '../provider.ts'

const ADDRESS = 'https:' + '//example.test'
const azure = (more: Partial<Draft> = {}): Draft => ({ kind: 'azure-openai', way: 'machine', ...more, fields: { address: ADDRESS, ...more.fields } })
const client = (fields: Draft['fields'] = {}): Draft => azure({ way: 'client', fields: { tenant: 't-1', clientId: 'c-1', ...fields } })

describe('what the settings have for a form', () => {
  test('of each provider and each way to sign in', () => {
    expect(valueOf(azure())).toEqual({ kind: 'azure-openai', address: ADDRESS, access: 'machine' })
    expect(valueOf(azure({ fields: { identity: ' id-1 ' } }))).toEqual({ kind: 'azure-openai', address: ADDRESS, access: { identity: 'id-1' } })
    expect(valueOf(azure({ way: 'key' }))).toEqual({ kind: 'azure-openai', address: ADDRESS, key: 'stored' })
    expect(valueOf(client())).toMatchObject({ access: { tenant: 't-1', clientId: 'c-1', secret: 'stored' } })
    expect(valueOf(client({ proof: 'certificate' }))).toMatchObject({ access: { tenant: 't-1', clientId: 'c-1', certificate: 'stored' } })
    expect(valueOf(client({ proof: 'certificate', isLocked: YES })).access).toEqual({ tenant: 't-1', clientId: 'c-1', certificate: 'stored', password: 'stored' })
    expect(valueOf({ kind: 'amazon-bedrock', way: 'key', fields: { region: 'eu-central-1' } })).toEqual({ kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: 'stored' } })
    expect(valueOf({ kind: 'amazon-bedrock', way: 'client', fields: { isTemporary: YES } }).access).toEqual({ accessKeyId: 'stored', secretAccessKey: 'stored', sessionToken: 'stored' })
    expect(valueOf({ kind: 'google-vertex', way: 'client', fields: { project: 'p-one', location: 'global' } })).toEqual({ kind: 'google-vertex', project: 'p-one', location: 'global', access: { serviceAccount: 'stored' } })
    expect(valueOf({ kind: 'anthropic', way: 'key', fields: {} })).toEqual({ kind: 'anthropic', key: 'stored' })
    expect(valueOf({ kind: 'openai-compatible', way: 'none', fields: { address: ADDRESS } })).toEqual({ kind: 'openai-compatible', address: ADDRESS, key: 'none' })
  })
  test('what is as usual is left out, and so is what belongs to another way or was typed before the choice changed', () => {
    const more = { api: 'responses', apiVersion: 'v1', firstAnswerWithin: '120', nextPieceWithin: '30', labels: ' eu,  no-training ' }
    expect(valueOf(azure({ fields: { ...more, nextPieceWithin: '1,800' } }))).toMatchObject({ nextPieceWithin: 1800 })
    expect(valueOf(azure({ fields: more }))).toEqual({ kind: 'azure-openai', address: ADDRESS, access: 'machine', labels: ['eu', 'no-training'], nextPieceWithin: 30 })
    expect(valueOf(azure({ way: 'key', fields: { identity: 'id-1', tenant: 't-1', signInAddress: ADDRESS, audience: ADDRESS } }))).toEqual({ kind: 'azure-openai', address: ADDRESS, key: 'stored' })
    expect(valueOf(azure({ fields: { api: 'chat', apiVersion: '2025-04-01-preview', audience: ADDRESS, signInAddress: ADDRESS } }))).toEqual({ kind: 'azure-openai', address: ADDRESS, access: 'machine', api: 'chat', signInAddress: ADDRESS })
  })
  test('comes back as it was', () => {
    for (const draft of [azure(), azure({ way: 'key', fields: { api: 'messages', labels: 'eu, no-training' } }), azure({ fields: { identity: 'id-1' } }), client(), client({ proof: 'certificate', isLocked: YES, audience: ADDRESS }), { kind: 'amazon-bedrock', way: 'client', fields: { region: 'eu-central-1', isTemporary: YES, nextPieceWithin: '30' } }, { kind: 'openai-compatible', way: 'none', fields: { address: ADDRESS, api: 'responses' } }] satisfies Draft[]) {
      expect(draftOf(valueOf(draft))).toEqual(draft)
    }
    // the Runtime writes the usual values too
    expect(draftOf({ kind: 'azure-openai', address: ADDRESS, access: 'machine', apiVersion: 'v1', firstAnswerWithin: 120, nextPieceWithin: 120, labels: [] })).toEqual(azure())
  })
})

test('the secrets that each way needs', () => {
  expect(partsOf(azure())).toEqual([])
  expect(partsOf(azure({ way: 'key' }))).toEqual(['key'])
  expect(partsOf(client())).toEqual(['secret'])
  expect(partsOf(client({ proof: 'certificate', isLocked: YES }))).toEqual(['certificate', 'password'])
  expect(partsOf({ kind: 'google-vertex', way: 'client', fields: {} })).toEqual(['serviceAccount'])
  expect(partsOf({ kind: 'google-vertex', way: 'machine', fields: {} })).toEqual([])
  expect(partsOf({ kind: 'amazon-bedrock', way: 'client', fields: {} })).toEqual(['accessKeyId', 'secretAccessKey'])
})

test('a change that another person has to agree to, and one with which the key that is kept goes away', () => {
  const other = azure({ fields: { address: `${ADDRESS}/other` } })
  expect([leadsElsewhere(azure(), other), leadsElsewhere(azure(), azure({ way: 'key' })), leadsElsewhere(azure(), azure({ fields: { labels: 'eu' } }))]).toEqual([true, false, false])
  expect([signsInOtherwise(azure(), other), signsInOtherwise(azure(), azure({ way: 'key' })), signsInOtherwise(client(), client({ clientId: 'c-2' })), signsInOtherwise(client(), client({ signInAddress: ADDRESS }))]).toEqual([false, true, true, true])
  expect(newLabels(azure({ fields: { labels: 'eu' } }), azure({ fields: { labels: 'no-training eu' } }))).toEqual(['no-training'])
  expect(newLabels(azure({ fields: { labels: 'eu' } }), azure())).toEqual([])
  expect([isSameDraft(azure(), azure({ fields: { labels: '  ', api: 'responses' } })), isSameDraft(azure(), other)]).toEqual([true, false])
})

test('what is wrong with it before anybody sends it', () => {
  const wrong = (draft: Draft) => Object.fromEntries(problemsOf(draft))
  expect(wrong(azure())).toEqual({})
  expect(wrong(azure({ way: 'client', fields: { address: 'example.test' } }))).toEqual({ address: 'address', tenant: 'missing', clientId: 'missing' })
  for (const address of ['ftp://x', `${ADDRESS}/?api-version=1`, `${ADDRESS}#x`, `https:${'//me:secret@'}example.test`]) expect(wrong(azure({ fields: { address } }))).toEqual({ address: 'address' })
  expect(wrong(emptyDraft('google-vertex'))).toEqual({ project: 'missing', location: 'missing' })
  expect(wrong({ kind: 'google-vertex', way: 'client', fields: { project: 'My project', location: 'Europe' } })).toEqual({ project: 'project', location: 'location' })
  expect(wrong({ kind: 'amazon-bedrock', way: 'key', fields: { region: 'Frankfurt' } })).toEqual({ region: 'region' })
  expect(wrong(client({ tenant: 'two words', firstAnswerWithin: '0', nextPieceWithin: '3601', labels: 'EU' }))).toEqual({ tenant: 'word', firstAnswerWithin: 'seconds', nextPieceWithin: 'seconds', labels: 'labels' })
  expect(wrong(azure({ fields: { labels: 'eu, eu' } }))).toEqual({ labels: 'labels' })
  expect(wrong(azure({ fields: { labels: Array.from({ length: 21 }, (_, at) => `l${at}`).join(' ') } }))).toEqual({ labels: 'labels' })
  // what is not shown is not wrong
  expect(wrong(azure({ fields: { tenant: 'two words' } }))).toEqual({})
  expect(labelsIn(' eu;no-training,\n x ')).toEqual(['eu', 'no-training', 'x'])
})

test('where in the form something stands that the Runtime has found', () => {
  const at = (draft: Draft, ...paths: string[]) => paths.map((path) => placeOf(draft, path))
  expect(at(client(), 'value.address', 'value.access.tenant', 'value.access', 'value.labels.0', 'value.kind', 'keys.secret')).toEqual(['address', 'tenant', 'way', 'labels', 'kind', 'keys.secret'])
  expect(at(client(), 'value', 'reason', 'keys.key', 'keys', 'value.access.identity', 'value.region')).toEqual([null, null, null, null, 'way', null])
  expect(at(azure({ way: 'key' }), 'value.key', 'value.tenant')).toEqual(['way', null])
})

test('a part of the sign-in can be a secret of the area, and nobody types that one', () => {
  const own = client({ proof: 'certificate', isLocked: YES })
  expect(ownPartsOf(own)).toEqual(['certificate', 'password'])
  const shared = withNamed(own, 'certificate', 'azure-certificate')
  expect(valueOf(shared).access).toEqual({ tenant: 't-1', clientId: 'c-1', certificate: { named: 'azure-certificate' }, password: 'stored' })
  expect(ownPartsOf(shared)).toEqual(['password'])
  expect(draftOf(valueOf(shared))).toEqual(shared)
  // its own again, and the other part stays as it was
  expect(ownPartsOf(withNamed(withNamed(shared, 'password', 'azure-password'), 'certificate', null))).toEqual(['certificate'])
  for (const [draft, value] of [
    [azure({ way: 'key', named: { key: 'shop-key' } }), { kind: 'azure-openai', address: ADDRESS, key: { named: 'shop-key' } }],
    [{ kind: 'amazon-bedrock', way: 'key', fields: { region: 'eu-central-1' }, named: { key: 'shop-key' } }, { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: { named: 'shop-key' } } }],
  ] as Array<[Draft, object]>) expect([valueOf(draft), draftOf(valueOf(draft))]).toEqual([value, draft] as never)
  // another way to sign in has other parts
  expect(valueOf({ ...azure({ named: { key: 'shop-key' } }), way: 'machine' })).toEqual({ kind: 'azure-openai', address: ADDRESS, access: 'machine' })
})
