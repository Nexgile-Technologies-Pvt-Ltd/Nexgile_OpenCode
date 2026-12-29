/**
 * The page "Connect documents" (KBS-8, #2001) in two places: the Runtime makes a form for each document system from the schema that checks its settings, and the Console
 * turns what a person types into settings, and settings into the form again. The real forms are taken here, so a system, a field or a way to sign in that comes into the
 * schema without words on the page is seen. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { formOfDocuments, hasMoreSites, moreOf, shownSystem, siteOf as siteOnPage, stepsOf, wordsOfDocuments } from '../../apps/agent-console/src/connections/document-systems.ts'
import { type Draft, draftOf, emptyDraft, fieldsOfPlace, fieldsOfWay, type Form, formOf, leadsElsewhere, partsIn, placeOf, problemsOf, settingsOf, systemIn, waysOf } from '../../apps/agent-console/src/http-services/form.ts'
import { choiceWords, labelIn } from '../../apps/agent-console/src/http-services/words.ts'
import { LOCALES } from '../../apps/agent-console/src/i18n/all.ts'
import { SYSTEMS } from '../../apps/agent-console/src/knowledge/systems.ts'
import { allowsMore, otherWay } from '../../apps/agent-runtime/src/area-settings/connection-kinds.ts'
import { documentSystemProblem, siteOf } from '../../packages/agent-runtime/src/connectors/document-systems/settings.ts'
import { connectionForms } from '../../packages/agent-runtime/src/connectors/forms.ts'

/** Over the line, as the page gets them. */
const known = JSON.parse(JSON.stringify(connectionForms())) as Parameters<typeof formOf>[0]
const of = (system: string): Form => formOfDocuments(formOf(known, 'document_system', system)!)
const forms: Array<[system: string, form: Form]> = known.forms.flatMap(({ kind, system }) => (kind === 'document_system' && system ? [[system.id, of(system.id)] as [string, Form]] : []))
type Settings = ReturnType<typeof settingsOf>

const TYPED: Record<string, string> = { tenant: 'acme.example', client_id: '11111111-2222-3333-4444-555555555555', identity: '66666666-7777-8888-9999-000000000000', email: 'reader@acme.test', tls: 'verify', ca: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----' }
const SITES = 'https://acme.sharepoint.com/sites/it-service\n\n  https://acme.sharepoint.com/teams/people  '
const typed = (system: string, name: string): string => (name === 'sites' ? SITES : name === 'url' ? (system === 'confluence' ? 'https://acme.atlassian.net' : 'https://wiki.acme.example/confluence') : TYPED[name]!)
const every = forms.flatMap(([system, form]) =>
  waysOf(form).map((way) => ({ system, form, way, draft: { ...emptyDraft(form), way, values: Object.fromEntries([...fieldsOfPlace(form), ...fieldsOfWay(form, way)].map(({ name }) => [name, typed(system, name)])) } satisfies Draft })))

test('each system that the Runtime can read stands on the page, with a line about it', () => {
  expect(forms.map(([system]) => system).sort()).toEqual(Object.keys(SYSTEMS).sort())
  expect(every.map(({ system, way }) => `${system} ${way}`)).toEqual([
    'sharepoint certificate', 'sharepoint machine', 'sharepoint secret', 'google_drive key', 'confluence token', 'confluence_data_center token', 'notion token',
  ])
  for (const [system] of forms) expect([system, moreOf(system) !== null]).toEqual([system, true])
  expect([moreOf('later'), moreOf('constructor'), stepsOf('later', 'token'), stepsOf('sharepoint', 'constructor'), stepsOf('constructor', 'token')]).toEqual([null, null, [], [], []])
})

test('each field, choice, way, part of a secret and step has words in both languages, and a system that is newer than the page has the names of the settings', () => {
  const missing: string[] = []
  const has = (what: string, key: string | null | undefined): void => {
    if (!key || !Object.values(LOCALES).every((texts) => (texts as Record<string, string>)[key])) missing.push(what)
  }
  for (const { system, form, way, draft } of every) {
    const words = wordsOfDocuments(system)
    const both = (what: string, { label, hint }: { label: string | null; hint: string | null }): void => {
      has(what, label)
      if (hint !== null) has(`${what}, hint`, hint)
    }
    both(`${system} ${way}`, words.way(way))
    // which way is the right one, nobody should have to know by its name
    if (waysOf(form).length > 1) has(`${system} ${way}, hint`, words.way(way).hint)
    for (const { name, choices = [] } of [...fieldsOfPlace(form), ...fieldsOfWay(form, way)]) {
      both(`${system}.${name}`, words.field(name))
      for (const choice of choices) if (choiceWords(name, choice) !== null) has(`${system}.${name}: ${choice}`, choiceWords(name, choice))
    }
    for (const part of partsIn(form, draft)) both(`${system} ${way}, ${part.name}`, words.part(part))
    expect([system, way, stepsOf(system, way).length > 1]).toEqual([system, way, true])
    for (const step of stepsOf(system, way)) has(`${system} ${way}, ${step}`, step)
  }
  expect(missing).toEqual([])
  const later = wordsOfDocuments('later')
  expect([labelIn((key) => key, later.way('later'), 'later'), later.field('sites').label, wordsOfDocuments('constructor').way('later').label]).toEqual(['later', 'connect.field.sites', null])
})

test('the rights that the page names are those of the guide', () => {
  const guide = readFileSync(resolve(import.meta.dir, '../../docs/agents/document-systems.md'), 'utf8')
  for (const [language, texts] of Object.entries(LOCALES)) {
    const said = every.flatMap(({ system, way }) => stepsOf(system, way).map((step) => (texts as Record<string, string>)[step]!)).join('\n')
    const names = [...new Set(said.match(/\b(?:read:[\w.:-]*\w|[A-Z]\w+(?:\.\w+)+)|“(?:fullcontrol|Contributor|Groups Reader|Users > Read|Read content|Connections)”|„(?:fullcontrol|Contributor|Groups Reader|Users > Read|Read content|Connections)“/g) ?? [])].map((name) => name.replace(/^[“„]|[”“]$/g, ''))
    expect([language, names.length]).toEqual([language, 20])
    expect([language, names.filter((name) => !guide.includes(name))]).toEqual([language, []])
  }
})

describe('what a person types becomes settings that the Runtime takes, and these become the same form', () => {
  for (const { system, form, way, draft } of every) {
    test(`${system}, ${way}`, () => {
      expect([...problemsOf(form, draft)]).toEqual([])
      const settings = settingsOf(form, draft)
      expect([settings.system, documentSystemProblem(settings)]).toEqual([system, null])
      expect(settings.sign_in).toEqual(way === 'machine' ? { machine: { identity: TYPED.identity } } : way)
      expect(systemIn('document_system', settings)).toBe(system)
      const again = draftOf(form, settings, false)
      expect([again.way, again.test]).toEqual([way, false])
      expect(settingsOf(form, again)).toEqual(settings)
      const shown = shownSystem({ settings, test: false }).settings
      expect([shown.system, shown.sign_in]).toEqual([SYSTEMS[system as keyof typeof SYSTEMS].title, settings.sign_in])
    })
  }
  test('of a machine with one identity only the word stands there', () => {
    const settings = settingsOf(of('sharepoint'), { ...emptyDraft(of('sharepoint')), way: 'machine', values: { sites: SITES } })
    expect(settings).toEqual({ system: 'sharepoint', sites: ['https://acme.sharepoint.com/sites/it-service', 'https://acme.sharepoint.com/teams/people'], sign_in: 'machine' })
    expect([documentSystemProblem(settings), draftOf(of('sharepoint'), settings, false).way]).toEqual([null, 'machine'])
  })
  test('what was typed into another way stays on the page and is not sent', () => {
    const draft = every.find(({ way }) => way === 'certificate')!.draft
    expect(Object.keys(settingsOf(of('sharepoint'), { ...draft, way: 'machine' })).sort()).toEqual(['sign_in', 'sites', 'system'])
  })
})

test('with only what is needed, the Runtime takes it too, and what is missing is said at its field', () => {
  for (const { system, form, way, draft } of every) {
    const needed = [...fieldsOfPlace(form), ...fieldsOfWay(form, way)].filter(({ isRequired }) => isRequired).map(({ name }) => name)
    const least = { ...draft, values: Object.fromEntries(Object.entries(draft.values).filter(([name]) => needed.includes(name))) }
    expect([system, way, documentSystemProblem(settingsOf(form, least))]).toEqual([system, way, null])
    expect([system, way, [...problemsOf(form, { ...draft, values: {} })].map(([at, { kind }]) => `${at} ${kind}`)]).toEqual([system, way, needed.map((name) => `${name} missing`)])
  }
})

test('what the Runtime says about a setting stands at the field that the person sees', () => {
  for (const { system, form, way, draft } of every) {
    for (const name of Object.keys(settingsOf(form, draft))) if (name !== 'system') expect([system, way, name, placeOf(form, way, `settings.${name}`)]).toEqual([system, way, name, name === 'sign_in' ? 'way' : name])
    for (const { name } of partsIn(form, draft)) expect(placeOf(form, way, `secret.${name}`)).toBe(`secret.${name}`)
  }
  expect([placeOf(of('sharepoint'), 'machine', 'settings.sign_in.machine.identity'), placeOf(of('sharepoint'), 'certificate', 'settings.sites.1')]).toEqual(['identity', 'sites'])
})

test('the secret has the parts of the way, and none where the machine of the Runtime is known', () => {
  const parts = (system: string, way: string): string[] => partsIn(of(system), every.find((one) => one.system === system && one.way === way)!.draft).map(({ name, isRequired }) => `${name}${isRequired ? '' : '?'}`)
  expect(every.map(({ system, way }) => [system, way, parts(system, way)])).toEqual([
    ['sharepoint', 'certificate', ['certificate', 'certificate_password?']], ['sharepoint', 'machine', []], ['sharepoint', 'secret', ['secret']],
    ['google_drive', 'key', ['key']], ['confluence', 'token', ['token', 'organisation_key?']], ['confluence_data_center', 'token', ['token']], ['notion', 'token', ['token']],
  ])
})

describe('who has to agree', () => {
  const saved = (settings: Settings) => ({ kind: 'document_system', settings }) as Parameters<typeof otherWay>[0]
  const ofRuntime = (before: Settings, after: Settings): [boolean, boolean] => [otherWay(saved(before), saved(after)).length > 0, allowsMore(saved(before), saved(after)).length > 0]
  const onPage = (form: Form, before: Settings, after: Settings): [boolean, boolean] => [
    leadsElsewhere(before, after, 'document_system'), hasMoreSites(draftOf(form, before, false).values.sites, draftOf(form, after, false).values.sites),
  ]
  test('another place or another account needs a second administrator on the page exactly where the Runtime asks for one', () => {
    for (const { system, way, form, draft } of every) {
      const before = settingsOf(form, draft)
      const changes: Settings[] = Object.keys(before).filter((name) => name !== 'system').map((name) => ({ [name]: name === 'sites' ? ['https://acme.sharepoint.com/sites/other'] : name === 'tls' ? 'off' : 'other.example' }))
      for (const change of [{}, ...changes, { sites: undefined }, { tls: undefined }]) {
        const after = Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, value]) => value !== undefined))
        expect([system, way, change, onPage(form, before, after)]).toEqual([system, way, change, ofRuntime(before, after)])
      }
    }
  })
  test('a site is the same one with another writing, and with what stands behind it', () => {
    const [one, other] = ['https://acme.sharepoint.com/sites/IT-Service', 'https://acme.sharepoint.com/sites/people']
    expect(hasMoreSites(one, 'https://ACME.sharepoint.com/sites/it-service/Shared%20Documents/')).toBeFalse()
    expect(hasMoreSites(`${one}\n${other}`, other)).toBeFalse()
    expect(hasMoreSites(other, `${one}\n${other}`)).toBeTrue()
    expect(hasMoreSites(undefined, one)).toBeTrue()
    expect(hasMoreSites(one, `${one}\nnot an address`)).toBeTrue()
    for (const site of [one, other, 'https://acme.sharepoint.com', 'https://acme.sharepoint.com/', 'https://acme.sharepoint.com/teams/X/Lists/a', 'https://acme.sharepoint.com/sites', 'https://acme-my.sharepoint.com/personal/mia']) expect(siteOnPage(site)).toBe(siteOf(site))
  })
})
