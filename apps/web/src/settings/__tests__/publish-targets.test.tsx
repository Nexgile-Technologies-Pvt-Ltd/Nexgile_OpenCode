/**
 * SRC-17 (#920): the places that approved specs are published to, in Connections (`pages/publish-model.ts`,
 * `pages/PublishTargets.tsx`): what is wrong with a new one before it is sent, the request it makes, the words for each
 * reason of the server, and the card. The dialogs need a page: `e2e/specs/specs-publishing.e2e.ts` walks through them.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, PUBLISH_TARGET_KINDS, PUBLISH_TARGET_PROBLEMS, PublishTarget, PublishTargetCreateBody, PublishTargetCredentialBody, PUBLISHING_LIMITS } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { emptyForm } from '../pages/connection-model'
import { addBody, addProblems, formOf, newCredentialBody, placeWords, publishProblem, rightsOf, targetProblem, type PublishForm } from '../pages/publish-model'
import { PublishTargetCard, type PublishTargetCardProps } from '../pages/PublishTargets'

const NOW = new Date('2026-12-23T12:00:00.000Z')
const wiki = (over: Partial<PublishForm> = {}): PublishForm => ({ ...emptyForm(), kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net', token: 'made-up-token', places: 'SPECS', ...over })
const site = (over: Partial<PublishForm> = {}): PublishForm => ({
  ...emptyForm(), kind: 'sharepoint', name: 'Files', tenant: 'fabrikam.onmicrosoft.com', clientId: '7c1d5f0e-0000-4000-a000-000000000003', secret: 'made-up-secret', places: 'https://fabrikam.sharepoint.com/sites/specs/Documents/Approved', ...over,
})
const sentence = expect.stringMatching(/^[A-Z][^{}]*\.$/)

describe('a new place', () => {
  test('the forms that are filled in make requests that the server takes, with one place', () => {
    for (const form of [wiki(), wiki({ kind: 'confluence_datacenter', address: 'https://confluence.fabrikam.test' }), site(), site({ ends: '2027-06-30' })]) {
      expect(addProblems(form, ['Another'], NOW)).toEqual({})
      expect(PublishTargetCreateBody.parse(addBody(form))).toMatchObject({ kind: form.kind, name: form.name, place: form.places })
    }
    expect(addBody(wiki({ places: '  SPECS ' }))).toMatchObject({ place: 'SPECS' })
    expect(addBody(wiki())).not.toHaveProperty('places')
  })

  test('what is missing or wrong is said at its field', () => {
    const problems = addProblems(wiki({ name: ' ', address: '', token: '', places: ' ' }), [], NOW)
    expect(Object.keys(problems).sort()).toEqual(['address', 'name', 'places', 'token'])
    expect(en(problems.places!.key)).toBe('Say where to publish.')
    expect(en(addProblems(wiki({ name: 'wiki' }), ['Wiki'], NOW).name!.key)).toBe('Another place has this name.')
    expect(en(addProblems(wiki({ places: 'x'.repeat(PUBLISHING_LIMITS.placeChars + 1) }), [], NOW).places!.key)).toBe('This is too long for an address.')
    expect(addProblems(wiki({ places: 'x'.repeat(PUBLISHING_LIMITS.placeChars) }), [], NOW)).toEqual({})
    expect(Object.keys(addProblems(site({ secret: '', clientId: 'no id' }), [], NOW)).sort()).toEqual(['clientId', 'secret'])
  })

  test('another credential is of the same kind; that of SharePoint can be of another app', () => {
    const target = { kind: 'sharepoint', clientId: '7c1d5f0e-0000-4000-a000-000000000003', credential: 'certificate' } as const
    const form = formOf(target, emptyForm())
    expect(form).toMatchObject({ kind: 'sharepoint', clientId: target.clientId, proof: 'certificate', secret: '', certificate: '' })
    expect(PublishTargetCredentialBody.parse(newCredentialBody({ ...form, proof: 'secret', secret: 'made-up-new-secret' }))).toMatchObject({ clientId: target.clientId, credential: { secret: 'made-up-new-secret' } })
    expect(PublishTargetCredentialBody.parse(newCredentialBody(wiki({ token: 'made-up-new-token' })))).toMatchObject({ credential: { token: 'made-up-new-token' } })
  })

  test('the field for the place and each right have words', () => {
    for (const kind of PUBLISH_TARGET_KINDS) {
      const { label, hint } = placeWords(kind)
      expect([en(label), en(hint)]).toEqual([kind === 'sharepoint' ? 'The folder' : 'The space', sentence])
      for (const [right, key] of rightsOf(kind)) expect([right, en(key)]).toEqual([right, sentence])
    }
  })
})

describe('a refusal', () => {
  test('each reason of the server has a sentence, and writing elsewhere names the places', () => {
    for (const reason of [...PUBLISH_TARGET_PROBLEMS, 'something_new', null]) {
      const { key, values } = publishProblem(reason, ['Sales', 'Legal'])
      expect([reason, en(key, values)]).toEqual([reason, sentence])
      expect(en(key, values)).not.toBe(key)
    }
    const { key, values } = publishProblem('writes_elsewhere', ['Sales', 'Legal'])
    expect(en(key, values)).toContain('It could write in other places too: Sales, Legal.')
    expect(en(publishProblem('writes_elsewhere').key)).not.toContain(':')
  })

  test('goes to its field, the rest above the buttons', () => {
    const refused = (details: unknown, code: 'validation_failed' | 'name_taken' | 'limit_reached' | 'feature_disabled' = 'validation_failed') => new PlatformApiError({ status: 400, code, message: 'no', details, requestId: 'r' } as never)
    const at = (path: string, more: object, form: PublishForm = wiki()) => targetProblem(refused([{ path, message: 'no', ...more }]), form).fieldProblems
    expect(at('body.place', { reason: 'place_invalid' })).toEqual({ places: { key: 'web.settings.publishing.form.spaceInvalid' } })
    expect(at('body.place', { reason: 'place_invalid' }, site())).toEqual({ places: { key: 'web.settings.publishing.form.folderInvalid' } })
    expect(at('body.place', { reason: 'places_closed' })).toEqual({ places: { key: 'web.settings.publishing.form.spaceClosed' } })
    expect(at('body.place', { reason: 'places_closed' }, site())).toEqual({ places: { key: 'web.settings.publishing.form.folderClosed' } })
    expect(at('body.credential.token', { reason: 'writes_elsewhere', places: ['Sales'] })).toEqual({ token: { key: 'web.settings.publishing.problem.writesElsewhereNamed', values: { places: 'Sales' } } })
    expect(at('body.credential.token', { reason: 'rights_missing', rights: ['write:page:confluence'] })!.token!.values).toEqual({ rights: 'write:page:confluence' })
    expect(Object.keys(at('body.credential', { reason: 'credential_refused' }, site({ proof: 'certificate' }))!)).toEqual(['certificate'])
    expect(targetProblem(refused(undefined, 'name_taken'), wiki()).fieldProblems).toEqual({ name: { key: 'web.settings.publishing.form.nameTaken' } })
    const full = targetProblem(refused({ limit: 10 }, 'limit_reached'))
    expect(en(full.key, full.values)).toBe('There can be 10 places. Remove one first.')
    expect(en(targetProblem(refused(undefined, 'feature_disabled')).key)).toBe('Publishing is turned off for now. The pages that were published stay.')
  })
})

describe('the card', () => {
  const target = (over: Partial<PublishTarget> = {}): PublishTarget => PublishTarget.parse({
    id: '00000000-0000-4000-8000-000000000001', kind: 'confluence_cloud', name: 'Wiki', state: 'ok', place: { name: 'Approved specs', url: 'https://fabrikam.atlassian.net/wiki/spaces/SPECS' }, tenant: null, clientId: null,
    address: 'https://fabrikam.atlassian.net/wiki', credential: 'token', credentialExpiresAt: null, lastCheckedAt: '2026-12-23T09:00:00.000Z', problem: null, elsewhere: [], projects: 2, createdAt: '2026-12-01T10:00:00.000Z', ...over,
  })
  const card = (over: Partial<PublishTarget> = {}, props: Partial<PublishTargetCardProps> = {}) => render(<PublishTargetCard target={target(over)} locale="en" now={NOW.getTime()} checking={false} enabled onAction={() => {}} {...props} />)
  const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>/g)].flatMap(([, attrs]) => {
    const action = /data-publish-action="(\w+)"/.exec(attrs!)?.[1]
    return action ? [/\sdisabled=""/.test(attrs!) ? `(${action})` : action] : []
  })

  test('says where it publishes, with a link, how many projects use it and what it signs in with', () => {
    const html = card()
    for (const part of ['Wiki', 'Working', 'Approved specs', '2 projects', 'Confluence Cloud']) expect(textOf(html)).toContain(part)
    expect(html).toContain('href="https://fabrikam.atlassian.net/wiki/spaces/SPECS"')
    expect(html).not.toContain('data-connection-finding')
    expect(textOf(card({ projects: 1 }))).toContain('1 project')
    expect(buttons(html)).toEqual(['check', 'credential', 'remove'])
  })

  test('a problem is said, with that nothing is published; an end within 30 days before it comes', () => {
    const failing = textOf(card({ state: 'failing', problem: 'writes_elsewhere', elsewhere: ['Sales'] }))
    for (const part of ['It could write in other places too: Sales.', 'Nothing is published there until this is solved.']) expect(failing).toContain(part)
    expect(textOf(card({ state: 'expired', credentialExpiresAt: '2026-12-20T00:00:00.000Z' }))).toContain('What it signs in with has ended.')
    expect(textOf(card({ credentialExpiresAt: '2027-01-10T00:00:00.000Z' }))).toMatch(/Jan 10, 2027|January 10, 2027/)
  })

  test('with the kill switch off only removing is left, and while a check runs nothing', () => {
    expect(buttons(card({}, { enabled: false }))).toEqual(['(check)', '(credential)', 'remove'])
    expect(buttons(card({}, { checking: true }))).toEqual(['(check)', '(credential)', '(remove)'])
  })
})
