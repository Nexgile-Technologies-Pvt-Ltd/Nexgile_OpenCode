/**
 * The page for an agent of another platform (OPN-3) in two places: the Runtime makes the form from the schema that checks the settings, and the Console
 * turns what a person chooses into settings, and settings into the form again. The real form is taken here, so a field that comes into the schema without
 * words on the page is seen. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import { type Draft, draftOf, emptyDraft, ENTRA, fieldsOfPlace, fieldsOfWay, type Form, type FormField, partsIn, problemsOf, settingsOf, waysOf } from '../../apps/agent-console/src/http-services/form.ts'
import { choiceWords, fieldWords, partWords, wayWords } from '../../apps/agent-console/src/http-services/words.ts'
import { LOCALES } from '../../apps/agent-console/src/i18n/all.ts'
import {
  type Agents, allowsMore, asCardSays, type Card, formOfAgents, hiddenOf, isAboutSignIn, isOf, isOutOfReach, nameFor, NAMES_AND_ADDRESSES, problemWords, sameAddress, skillsOf, toldIn, withMore, withSkill,
} from '../../apps/agent-console/src/other-agents/words.ts'
import { A2aSettingsSchema } from '../../packages/agent-runtime/src/connectors/a2a/settings.ts'
import { agentForms, connectionForms } from '../../packages/agent-runtime/src/connectors/forms.ts'
import { PERSONAL } from '../../apps/agent-console/src/pages/kinds.ts'

/** Over the line, as the page gets it. */
const form: Form = formOfAgents({ form: JSON.parse(JSON.stringify(agentForms())) } as Agents)
type Settings = ReturnType<typeof settingsOf>

const URL = 'https://freight.example.com/.well-known/agent-card.json'
const EVERYWHERE: Settings = {
  url: URL, agent_at: 'https://agents.example.com', skills: { 'find-shipment': 'reads', 'change-delivery-day': 'changes' }, hide: ['name', 'address'],
  tls: 'verify', ca: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n', client_certificate: true, signed: true, seconds: 90, days: 3, a_minute: 3, call_back: true, at_once: 4, per_second: 10, per_day: 50_000, number_header: 'X-Correlation-ID',
}
const WAYS: Record<string, unknown> = {
  basic: { basic: { user: 'agents' } },
  entra: { oauth: { token_url: 'https://login.microsoftonline.com/house.example/oauth2/v2.0/token', client_id: '7d1', scope: 'api://freight/.default' } },
  bearer: 'bearer',
  header: { header: 'X-Api-Key' },
  oauth: { oauth: { token_url: 'https://id.freight.example.com/token', client_id: 'agents', scope: 'ask' } },
  none: 'none',
}
const flat = (fields: readonly FormField[], place = ''): Array<{ place: string; field: FormField }> =>
  fields.flatMap((field) => {
    const here = place === '' ? field.name : `${place}.${field.name}`
    return [{ place: here, field }, ...flat((field.fields ?? []) as FormField[], here)]
  })
const draft = (settings: Settings = {}, test = false): Draft => draftOf(form, { url: URL, ...settings }, test)
const card = (over: Partial<Card> = {}): Card => ({
  name: 'Freight agent', version: '3.1', description: null, provider: null, documentation: null, signature: 'right', worksAt: null, speaks: '1.0', needs: [], canCallBack: true, hasMore: false, signIns: [], skills: [], ...over,
})

describe('every setting has its place on the page', () => {
  test('there is a way to sign in for each one of the schema, with Entra and the certificate', () => {
    expect(waysOf(form)).toEqual(['basic', 'entra', 'certificate_alone', 'bearer', 'header', 'oauth', 'none'])
  })
  test('the form of the other pages has no such kind, because this one shows a card', () => {
    expect(connectionForms().forms.map(({ kind }) => kind as string)).not.toContain('a2a')
    // the skills and what is hidden are chosen beside the card
    expect(fieldsOfPlace(form).map(({ name }) => name).toSorted()).toEqual(Object.keys(EVERYWHERE).filter((name) => !['skills', 'hide', 'client_certificate'].includes(name)).toSorted())
    expect(Object.keys(A2aSettingsSchema.shape).toSorted()).toEqual([...Object.keys(EVERYWHERE), 'sign_in'].toSorted())
  })
  test('each way, field, choice and part of a secret has words in both languages', () => {
    const missing: string[] = []
    const has = (what: string, key: string | null | undefined): void => {
      if (!key || !Object.values(LOCALES).every((texts) => (texts as Record<string, string>)[key])) missing.push(what)
    }
    for (const way of waysOf(form)) for (const key of Object.values(wayWords(way))) has(way, key)
    for (const { place, field } of [...flat(fieldsOfPlace(form)), ...waysOf(form).flatMap((way) => flat(fieldsOfWay(form, way), way))]) {
      has(place, fieldWords(place).label)
      for (const choice of field.choices ?? []) if (choiceWords(place, choice) !== null) has(`${place}: ${choice}`, choiceWords(place, choice))
    }
    for (const sign_in of Object.values(WAYS)) for (const part of partsIn(form, draft({ sign_in }))) has(part.name, partWords(part).label)
    for (const one of [...PERSONAL, 'secret']) has(one, `content.kind.${one}`)
    expect(missing).toEqual([])
  })
  test('the seconds and the signature of the agent have other words than those of a token', () => {
    for (const name of ['seconds', 'signed']) expect(fieldWords(name).label).not.toBe(fieldWords(`oauth.signed.${name}`).label)
  })
})

describe('settings become a form, and the form becomes the same settings', () => {
  for (const [way, sign_in] of Object.entries(WAYS)) {
    test(way, () => {
      for (const given of [{ url: URL, sign_in }, { ...EVERYWHERE, sign_in }]) {
        const { client_certificate: shows, ...settings } = given as Settings
        const all = way === 'none' ? settings : { ...settings, ...(shows !== undefined && { client_certificate: shows }) }
        expect(A2aSettingsSchema.safeParse(all).error?.issues ?? []).toEqual([])
        const shown = draftOf(form, all, true)
        expect([shown.way, shown.test, [...problemsOf(form, shown)]]).toEqual([way, true, []])
        expect(settingsOf(form, shown)).toEqual(all)
      }
    })
  }
  test('a new one has only what somebody chose', () => {
    const { way } = emptyDraft(form)
    expect(settingsOf(form, { ...emptyDraft(form), way: 'none', values: { url: URL } })).toEqual({ url: URL, sign_in: 'none' })
    expect(waysOf(form)).toContain(way)
  })
})

describe('skills, and what the other side is told', () => {
  test('a skill is chosen, counts as something else, and is taken away again', () => {
    let skills = withSkill({}, 'find-shipment', 'reads')
    skills = withSkill(skills, 'change-delivery-day', 'changes')
    expect(withSkill(skills, 'find-shipment', 'changes')).toEqual({ 'change-delivery-day': 'changes', 'find-shipment': 'changes' })
    expect(withSkill(withSkill(skills, 'find-shipment', null), 'change-delivery-day', null)).toEqual({})
  })
  test('names that objects have already are skills like all others', () => {
    for (const id of ['constructor', '__proto__', 'toString', 'rotate-secret', 'Prüfe 1 €']) {
      const chosen = withMore(draft(), 'skills', withSkill({}, id, 'reads'))
      expect(Object.entries(skillsOf(chosen.more))).toEqual([[id, 'reads']])
      expect(Object.keys((settingsOf(form, chosen).skills ?? {}) as object)).toEqual([id])
    }
  })
  test('an empty list is not in the settings', () => {
    const chosen = withMore(withMore(draft(), 'skills', { a: 'reads' }), 'hide', ['name'])
    expect(settingsOf(form, chosen)).toMatchObject({ skills: { a: 'reads' }, hide: ['name'] })
    const none = withMore(withMore(chosen, 'skills', {}), 'hide', [])
    expect([skillsOf(none.more), hiddenOf(none.more), settingsOf(form, none)]).toEqual([{}, [], { url: URL, sign_in: 'none' }])
  })
  test('which of the three is shown', () => {
    expect([toldIn([]), toldIn(NAMES_AND_ADDRESSES), toldIn(['email', 'address', 'name']), toldIn(['address', 'name']), toldIn(['name']), toldIn(['name', 'phone']), toldIn(['name', 'address', 'phone'])]).toEqual(['same', 'names', 'names', 'chosen', 'chosen', 'chosen', 'chosen'])
  })
})

describe('what a second administrator has to agree to', () => {
  const before = draft({ skills: { find: 'reads', move: 'changes' }, hide: ['name'], signed: true })
  const allows = (change: (one: Draft) => Draft): boolean => allowsMore(before, change(before))
  test('nothing is said where nothing more is allowed', () => {
    expect(allows((one) => one)).toBe(false)
    expect(allows((one) => withMore(one, 'skills', { find: 'changes', move: 'changes', more: 'reads' }))).toBe(false)
    expect(allows((one) => withMore(one, 'skills', {}))).toBe(false)
    expect(allows((one) => withMore(one, 'hide', ['name', 'phone']))).toBe(false)
    expect(allowsMore(draft({}, true), draft())).toBe(false)
  })
  test('less is hidden, a change counts as a read, a signature is not wanted any more, or tests reach it', () => {
    expect(allows((one) => withMore(one, 'hide', ['phone']))).toBe(true)
    expect(allows((one) => withMore(one, 'skills', { find: 'reads', move: 'reads' }))).toBe(true)
    expect(allows((one) => ({ ...one, values: { ...one.values, signed: '' } }))).toBe(true)
    expect(allows((one) => ({ ...one, test: true }))).toBe(true)
  })
})

describe('what the card proposes', () => {
  const said = (signIns: Card['signIns']): Settings | null => {
    const filled = asCardSays(form, draft(), card({ signIns }))
    return filled && settingsOf(form, filled)
  }
  test('the best way that the Runtime has, and what the card knows of it', () => {
    expect(said([{ way: 'program', tokenUrl: 'https://id.example.com/token', scopes: ['ask', 'look'] }])?.sign_in).toMatchObject({ oauth: { token_url: 'https://id.example.com/token', scope: 'ask look' } })
    expect(said([{ way: 'header', header: 'X-Key' }, { way: 'bearer' }])?.sign_in).toEqual({ header: 'X-Key' })
    expect(said([{ way: 'other', name: 'Kerberos' }, { way: 'bearer' }])?.sign_in).toBe('bearer')
    expect(said([{ way: 'certificate' }])).toMatchObject({ sign_in: 'none', client_certificate: true })
    expect(said([{ way: 'none' }])?.sign_in).toBe('none')
  })
  test('what somebody has typed stays when the card is read again', () => {
    const signIns: Card['signIns'] = [{ way: 'program', tokenUrl: 'https://id.example.com/token', scopes: ['ask'] }]
    const typed = asCardSays(form, draft(), card({ signIns }))!
    const again = asCardSays(form, { ...typed, values: { ...typed.values, 'oauth.client_id': 'ours' } }, card({ signIns }))!
    expect(again.values['oauth.client_id']).toBe('ours')
  })
  test('a card that says nothing changes nothing, and one with ways that nobody has is no proposal', () => {
    expect(said([])).toEqual({ url: URL, sign_in: 'none' })
    expect(said([{ way: 'other', name: 'Kerberos' }])).toBeNull()
  })
  test('a name that the Runtime takes, and that nobody has', () => {
    const name = (called: string, address = URL, taken: readonly string[] = []): string => nameFor({ name: called }, address, taken)
    expect(name('Freight agent')).toBe('freight-agent')
    expect(name('Freight agent', URL, ['freight-agent', 'freight-agent-2'])).toBe('freight-agent-3')
    expect(name('Prüf-Agent (Köln)')).toBe('pruf-agent-koln')
    expect(name('貨物')).toBe('example-freight')
    expect(name('貨物', 'https://www.fracht.test')).toBe('fracht')
    expect(name('貨物', 'no address')).toBe('agent')
    expect(name('123')).toBe('example-freight')
    expect(name('a'.repeat(300)).length).toBeLessThanOrEqual(63)
    for (const one of ['Freight agent', '貨物', '-- x --', '1a2b', 'É'.repeat(80), 'x\u0000y']) expect(name(one)).toMatch(/^[a-z][a-z0-9-]{0,62}$/)
  })
  test('one without a version that the Runtime speaks, or with an extension that it lacks, is out of reach', () => {
    expect([isOutOfReach(card()), isOutOfReach(card({ speaks: null })), isOutOfReach(card({ needs: ['https://x.example/e'] }))]).toEqual([false, true, true])
  })
  test('what was seen belongs to the address that was typed, and to the one where the card was found', () => {
    const seen = { typed: 'freight.example.com', looked: { address: URL } }
    expect([isOf(seen, 'freight.example.com/'), isOf(seen, URL), isOf(seen, 'https://freight.example.com'), isOf(null, URL)]).toEqual([true, true, false, false])
  })
  test('the same address, also with a line at its end', () => {
    expect([sameAddress('https://a.example/', ' https://a.example'), sameAddress('https://a.example/x', 'https://a.example')]).toEqual([true, false])
  })
})

test('each problem has a sentence, also one that these words do not know', () => {
  expect(problemWords('no_card')).toBe('a2a.problem.noCard')
  for (const code of ['later', 'constructor', '']) expect(problemWords(code)).toBe('a2a.problem.other')
  expect([isAboutSignIn('sign_in_needed'), isAboutSignIn('no_card')]).toEqual([true, false])
})
test('Entra is there for an agent too', () => {
  expect(draft({ sign_in: WAYS.entra }).way).toBe(ENTRA)
})
