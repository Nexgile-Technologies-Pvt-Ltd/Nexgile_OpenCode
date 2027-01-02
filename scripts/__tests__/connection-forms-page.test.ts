/**
 * The pages for connections (CNX-1) in two places: the Runtime makes a form for each kind from the schema that checks its settings, and the Console shows any
 * form that it gets. The real forms are taken here, so a kind, a field or a choice that comes into a schema without words on the page is seen. The kinds with
 * tests of their own beside this one: http (`http-service-page`), sql (`database-page`), a2a (`other-agent-page`).
 */
import { describe, expect, test } from 'bun:test'
import { APPS } from '../../packages/agent-connectors/src/all/index.ts'
import { exampleSettings, waysOf as waysOfApp } from '../../packages/agent-connectors/src/settings/index.ts'
import { draftForApp, formOfApp, wordsOfApp } from '../../apps/agent-console/src/connections/app-form.ts'
import { kindName } from '../../apps/agent-console/src/connections/kind-names.ts'
import { kindMore } from '../../apps/agent-console/src/connections/kinds.ts'
import { gitAllowsMore, lacksAddress, USUALLY_NOT_IN_CODE as NOT_IN_CODE_ON_PAGE } from '../../apps/agent-console/src/connections/git-form.ts'
import { hiddenOf, hiding, USUALLY_HIDDEN as HIDDEN_ON_PAGE, webAllowsMore } from '../../apps/agent-console/src/connections/web-form.ts'
import { type Draft, draftOf, emptyDraft, ENTRA, fieldsOfPlace, fieldsOfWay, type Form, type FormField, formOf, type Kind, leadsElsewhere, partsIn, placeOf, problemsOf, settingsOf, waysOf } from '../../apps/agent-console/src/http-services/form.ts'
import { choiceWords, fieldWords, type FormWords, partWords, wayWords, wordsOfKind } from '../../apps/agent-console/src/http-services/words.ts'
import { LOCALES } from '../../apps/agent-console/src/i18n/all.ts'
import { allowsMore, otherWay } from '../../apps/agent-runtime/src/area-settings/connection-kinds.ts'
import { appSettingsProblem } from '../../packages/agent-runtime/src/connectors/app/settings.ts'
import { connectionForms, formsOfArea } from '../../packages/agent-runtime/src/connectors/forms.ts'
import { mcpSettingsProblem } from '../../packages/agent-runtime/src/connectors/mcp/settings.ts'
import { serviceNowSettingsProblem } from '../../packages/agent-runtime/src/connectors/servicenow/settings.ts'
import { sharePointSettingsProblem } from '../../packages/agent-runtime/src/connectors/sharepoint/settings.ts'
import { USUALLY_HIDDEN, webSettingsProblem } from '../../packages/agent-runtime/src/connectors/web/index.ts'
import { gitSettingsProblem, USUALLY_NOT_IN_CODE } from '../../packages/agent-runtime/src/connectors/git/settings.ts'
import { sftpSettingsProblem } from '../../packages/agent-runtime/src/connectors/sftp/settings.ts'
import { WorkerSettingsSchema } from '../../packages/agent-runtime/src/workers/settings.ts'

/** Over the line, as the page gets them. */
const known = JSON.parse(JSON.stringify(connectionForms())) as Parameters<typeof formOf>[0]
const of = (kind: Kind): Form => formOf(known, kind)!
type Settings = ReturnType<typeof settingsOf>

const CLIENT = { token_url: 'https://id.house.example/token', client_id: 'agents', scope: 'read', audience: 'house', client_in: 'body' }
const PERSON = { ...CLIENT, authorize_url: 'https://id.house.example/authorize' }
const READS = 'offline_access Sites.Read.All'
const OF_SERVER = { issuer: 'https://id.house.example', resource: 'https://tools.house.example/mcp' }
const KEY_OF_SERVER = `SHA256:${'A'.repeat(43)}`
/** One of each way with every field that it has, and one with what is needed alone. */
const FULL: Record<Exclude<Kind, 'app' | 'http' | 'sql'>, { problem(settings: unknown): string | null; settings: Settings[] }> = {
  servicenow: {
    problem: serviceNowSettingsProblem,
    settings: [
      { url: 'https://house.service-now.example', sign_in: { basic: { user: 'agents' } } },
      ...[{ basic: { user: 'agents' } }, { oauth: CLIENT }, { person: PERSON }, { header: 'x-sn-apikey' }].map((sign_in) => ({ url: 'https://house.service-now.example', tls: 'verify', attempt_column: 'u_attempt', at_once: 4, per_second: 10, sign_in })),
    ],
  },
  sharepoint: {
    problem: sharePointSettingsProblem,
    settings: [
      { sites: ['https://house.sharepoint.example/sites/policies'], sign_in: { person: { token_url: PERSON.token_url, client_id: 'agents', scope: READS, authorize_url: PERSON.authorize_url } } },
      { url: 'https://graph.house.example/v1.0', sites: ['https://house.sharepoint.example/sites/policies', 'https://house.sharepoint.example/sites/forms'], tls: 'verify', at_once: 4, per_second: 10, sign_in: { person: { ...PERSON, scope: READS } } },
      ...[{ scope: READS, more: {} }, { scope: 'offline_access Sites.ReadWrite.All', more: { may_write: true } }].map(({ scope, more }) => ({
        sites: ['https://house.sharepoint.example/sites/policies'], files: { folder: 'https://house.sharepoint.example/sites/policies/Shared%20Documents/Claims', ...more }, sign_in: { person: { ...PERSON, scope } },
      })),
    ],
  },
  sftp: {
    problem: sftpSettingsProblem,
    settings: [
      { host: 'files.house.example', user: 'agents', host_key: KEY_OF_SERVER, folder: '/claims', sign_in: 'password' },
      { host: 'files.house.example', port: 2222, user: 'agents', host_key: KEY_OF_SERVER, next_host_key: `SHA256:${'B'.repeat(43)}`, folder: 'claims', may_write: true, unfinished: ['.writing', '.part'], done_sign: '{name}.ok', quiet_seconds: 120, at_once: 2, sign_in: 'key' },
    ],
  },
  git: {
    problem: gitSettingsProblem,
    settings: [
      { server: 'github', repositories: ['house/shop'], sign_in: 'token' },
      ...['none', { basic: { user: 'agents' } }, { app: { app_id: '4711', installation_id: '15' } }].map((sign_in) => ({
        server: 'github', url: 'https://git.house.example', repositories: ['house/shop', 'tools/*'], branches: 'bot/', never: ['*.pem', 'infra/'], hide: ['secret'], author_email: 'agents@house.example', tls: 'verify', at_once: 4, per_second: 10, sign_in,
      })),
      { server: 'azure_devops', url: 'https://dev.azure.example/house', repositories: ['Shop/web'], sign_in: 'token' },
    ],
  },
  mcp: {
    problem: mcpSettingsProblem,
    settings: [
      { url: OF_SERVER.resource, sign_in: 'none' },
      ...['none', 'bearer', { header: 'X-Api-Key' }, { oauth: { ...CLIENT, ...OF_SERVER } }, { oauth: { ...CLIENT, ...OF_SERVER, client_in: 'signed' } }, { person: { ...PERSON, ...OF_SERVER, client_in: 'none', tells_issuer: true } }].map((sign_in) => ({
        url: OF_SERVER.resource, protocol: '2025-11-25', tls: 'verify', pass_on: ['x-acme-tenant', 'x-acme-desk'], allow: { tools: ['find_order'], texts: ['crm://price-list', 'crm://invoices/{id}'], prompts: ['summary'] }, sign_in,
      })),
    ],
  },
  web: {
    problem: webSettingsProblem,
    settings: [
      { sites: ['customs.house.example'] },
      { search: 'brave', sites: ['*'], country: 'DE', language: 'de', at_once: 4, per_second: 1 },
      { search: 'perplexity', sites: ['*'], country: 'DE' },
      { search: 'anthropic', model: 'the-model', url: 'https://gateway.house.example/v1', tls: 'verify', sites: ['*.house.example', 'post.example'], never: ['old.house.example'], inside: ['wiki.house.example'], browser: true, forms: ['post.example'], hide: ['iban', 'name'] },
    ],
  },
  worker: { problem: (settings) => WorkerSettingsSchema.safeParse(settings).error?.message ?? null, settings: [{}, { functions: { 'tax-lookup': { secrets: ['tax-table', 'proxy'] }, 'send-letter': { secrets: ['printer'] } } }] },
}
const flat = (fields: readonly FormField[], place = ''): Array<{ place: string; field: FormField }> =>
  fields.flatMap((field) => {
    const here = place === '' ? field.name : `${place}.${field.name}`
    return [{ place: here, field }, ...flat((field.fields ?? []) as FormField[], here)]
  })
/** Every word that the page needs for a form, which the languages lack. */
function lacking(form: Form, words: FormWords, drafts: Draft[]): string[] {
  const missing: string[] = []
  const has = (what: string, key: string | null | undefined): void => {
    if (!key || !Object.values(LOCALES).every((texts) => (texts as Record<string, string>)[key])) missing.push(`${form.kind}: ${what}`)
  }
  const both = (what: string, { label, hint, said }: ReturnType<FormWords['way']>): void => {
    if (said) return
    has(what, label)
    if (hint !== null) has(`${what}, hint`, hint)
  }
  for (const way of waysOf(form)) both(way, words.way(way))
  // what is always there needs no box to tick, and a person gives the name of an entry, such as a function, and of its secret
  for (const { place, field } of [...flat(fieldsOfPlace(form)), ...waysOf(form).flatMap((way) => flat(fieldsOfWay(form, way), way))]) {
    if (field.type !== 'group' || !field.isRequired) both(place, words.field(place))
    for (const choice of field.choices ?? []) if (choiceWords(place, choice) !== null) has(`${place}: ${choice}`, choiceWords(place, choice))
  }
  if (form.signIn.length > 0) for (const part of drafts.flatMap((draft) => partsIn(form, draft))) both(part.name, words.part(part))
  return missing
}

describe('each kind has its words and its form', () => {
  test('the forms are those of the kinds that this page knows, and each has a name and says for whom it is', () => {
    const kinds = [...new Set(known.forms.map(({ kind }) => kind))]
    expect(kinds.toSorted()).toEqual(['app', 'document_system', 'git', 'http', 'mcp', 'servicenow', 'sftp', 'sharepoint', 'sql', 'web', 'worker'])
    const t = ((key: string) => key) as unknown as Parameters<typeof kindName>[0]
    for (const kind of [...kinds, 'a2a']) for (const key of [kindName(t, kind), kindMore(kind)]) expect([kind, Object.values(LOCALES).every((texts) => Boolean((texts as Record<string, string>)[key!]))]).toEqual([kind, true])
    expect([kindName(t, 'later'), kindMore('later'), kindName(t, 'constructor'), kindMore('__proto__')]).toEqual(['later', null, 'constructor', null])
  })
  test('each way, field, choice and part of a secret has words in both languages', () => {
    for (const [kind, { settings }] of Object.entries(FULL)) expect(lacking(of(kind as Kind), wordsOfKind(kind), settings.map((one) => draftOf(of(kind as Kind), one, false)))).toEqual([])
  })
  test('the tabs are the ways of the schema: Entra and a certificate stand only where the kind knows them', () => {
    expect([waysOf(of('servicenow')), waysOf(of('sharepoint')), waysOf(of('mcp')), waysOf(of('worker'))]).toEqual([['basic', 'header', 'oauth', 'person'], ['person'], ['bearer', 'header', 'oauth', 'person', 'none'], []])
    expect(waysOf(of('http'))).toContain(ENTRA)
  })
})

describe('settings become a form, and the form becomes the same settings', () => {
  for (const [kind, { problem, settings }] of Object.entries(FULL)) {
    test(kind, () => {
      const form = of(kind as Kind)
      for (const given of settings) {
        expect([given, problem(given)]).toEqual([given, null])
        const shown = draftOf(form, given, false)
        expect([...problemsOf(form, shown)]).toEqual([])
        expect(settingsOf(form, shown)).toEqual(given)
      }
    })
  }
  test('a server for files: who signs in stands beside the way, and what nobody writes is the usual', () => {
    const form = of('sftp')
    const { sign_in: _, ...settings } = FULL.sftp.settings[0]!
    const shown = draftOf(form, settings, false)
    expect([shown.way, shown.values.user, shown.more, waysOf(form)]).toEqual(['password', 'agents', undefined, ['password', 'key']])
    expect([{ ...settings, port: 22 }, { ...settings, folder: '/other', may_write: true }, { ...settings, host: 'files.other.example' }, { ...settings, port: 2222 }, { ...settings, user: 'other' }, { ...settings, host_key: 'x' }, { ...settings, next_host_key: 'x' }, { ...settings, sign_in: 'key' }].map((next) => leadsElsewhere(FULL.sftp.settings[0]!, next))).toEqual([false, false, true, true, true, true, true, true])
    expect(['settings.user', 'settings.folder', 'settings.sign_in', 'settings.host_key'].map((field) => placeOf(form, 'password', field))).toEqual(['user', 'folder', 'way', 'host_key'])
    expect(partsIn(form, { ...shown, way: 'key' })).toEqual([{ name: 'private_key', isRequired: true, isLong: true }, { name: 'private_key_password', isRequired: false, isLong: false }])
  })
  test('without the switch for files, nobody is asked about files in another system', () => {
    const [on, off] = [true, false].map((hasFiles) => formsOfArea({ hasFiles, hasBrowser: true, hasKnowledge: true, hasComputers: true }).forms)
    const asks = (forms: typeof on) => [forms!.some(({ kind }) => kind === 'sftp'), forms!.find(({ kind }) => kind === 'sharepoint')!.fields.some(({ name }) => name === 'files')]
    expect([asks(on), asks(off), off!.length]).toEqual([[true, true], [false, false], on!.length - 1])
  })
  test('a token of Entra stays OAuth where the kind can show no certificate', () => {
    const settings = { url: OF_SERVER.resource, sign_in: { oauth: { token_url: known.entra.token_url.replace('{tenant}', 'house.example'), client_id: '7d1', scope: 'api://tools/.default' } } }
    const shown = draftOf(of('mcp'), settings, false)
    expect([shown.way, settingsOf(of('mcp'), shown)]).toEqual(['oauth', settings])
  })
})

describe('the functions of a worker, and lists', () => {
  const form = of('worker')
  const typed = (...functions: Array<[name: string, secrets: string]>): Draft => ({ ...emptyDraft(form), entries: { functions: functions.map(([name, secrets]) => ({ name, values: { secrets } })) } })
  test('an empty line counts for nothing, and a name and each secret lose the spaces at their ends', () => {
    expect(settingsOf(form, typed([' tax-lookup ', ' tax-table \n\n proxy\n'], ['', ' ']))).toEqual({ functions: { 'tax-lookup': { secrets: ['tax-table', 'proxy'] } } })
    expect([settingsOf(form, typed()), [...problemsOf(form, typed())]]).toEqual([{}, []])
  })
  test('one without a name, one without a secret, and the same name twice are said at the field', () => {
    const problemOf = (draft: Draft) => problemsOf(form, draft).get('functions')?.kind
    expect([problemOf(typed(['', 'tax-table'])), problemOf(typed(['a', 'x'], ['a ', 'y'])), problemOf(typed(['a', ' '])), problemOf(typed(['a', 'x']))]).toEqual(['noName', 'twice', 'onlyNames', undefined])
  })
  test('a list that has to be there and is empty is missing', () => {
    const sharepoint = of('sharepoint')
    expect(problemsOf(sharepoint, { ...emptyDraft(sharepoint), values: { sites: ' \n ' } }).get('sites')).toEqual({ kind: 'missing' })
    // where the Runtime says something about one of them, the list shows it
    expect([placeOf(sharepoint, 'person', 'settings.sites.1'), placeOf(form, 'none', 'settings.functions.tax-lookup.secrets.0'), placeOf(of('mcp'), 'none', 'settings.allow.tools.3')]).toEqual(['sites', 'functions', 'allow.tools'])
  })
})

describe('the web', () => {
  const form = of('web')
  const typed = (values: Draft['values']): Draft => ({ ...emptyDraft(form), values: { sites: 'customs.example', ...values } })
  const placesOf = (values: Draft['values'], where: 'first' | 'more') => fieldsOfPlace(form).map(({ name }) => name).filter((name) => wordsOfKind('web').stands!(name, typed(values)) === where)

  test('who searches is asked at once, a model only where one searches, and forms only of a browser', () => {
    // what a workbench may reach is asked at once as well (TOL-4)
    expect(placesOf({}, 'first')).toEqual(['search', 'sites', 'browser', 'programs', 'packages'])
    expect(placesOf({}, 'more')).toEqual(['never', 'inside'])
    expect(placesOf({ search: 'brave' }, 'more')).toEqual(['url', 'tls', 'never', 'inside', 'country', 'language', 'at_once', 'per_second', 'per_day'])
    // Perplexity has a model of its own for questions, so naming one is what few need
    expect(placesOf({ search: 'perplexity' }, 'first')).not.toContain('model')
    expect(placesOf({ search: 'perplexity' }, 'more')).toContain('model')
    expect(placesOf({ search: 'openai', browser: 'yes' }, 'first')).toEqual(['search', 'model', 'sites', 'browser', 'forms', 'sign_ins', 'programs', 'packages'])
  })
  test('only a search needs a key, and another search needs another one', () => {
    expect([partsIn(form, typed({})), partsIn(form, typed({ search: 'brave' }))]).toEqual([[], [{ name: 'key', isRequired: true, isLong: false }]])
    expect([leadsElsewhere({ search: 'brave', sites: ['a.example'] }, { search: 'tavily', sites: ['a.example'] }), leadsElsewhere({ search: 'brave', sites: ['a.example'] }, { search: 'brave', sites: ['b.example'] })]).toEqual([true, false])
  })
  test('a site where an agent signs in needs its password, beside the key of the search and under the name of the site', () => {
    const settings = { search: 'brave', sites: ['portal.example'], browser: true, sign_ins: { 'portal.example': { name: 'clerk@corner.example' } } }
    const shown = draftOf(form, settings, false)
    expect([shown.entries, settingsOf(form, shown)]).toEqual([{ sign_ins: [{ name: 'portal.example', values: { name: 'clerk@corner.example' } }] }, settings])
    expect(partsIn(form, shown).map(({ name }) => name)).toEqual(['key', 'portal.example'])
    const { part, entry } = wordsOfKind('web')
    expect([part({ name: 'key', isLong: false }).label, part({ name: 'portal.example', isLong: false }), entry!('sign_ins'), entry!('functions')]).toEqual(['connect.part.key', { label: 'connect.part.site', hint: null, values: { site: 'portal.example' } }, 'connect.entry.site', null])
    expect([problemsOf(form, { ...shown, entries: { sign_ins: [{ name: 'portal.example', values: {} }] } }).get('sign_ins')?.kind, placeOf(form, 'none', 'settings.sign_ins.portal.example')]).toEqual(['onlyNames', 'sign_ins'])
  })
  test('what never goes out is what the Runtime says, until somebody chooses', () => {
    expect([...HIDDEN_ON_PAGE].sort()).toEqual([...USUALLY_HIDDEN].sort())
    const more = hiding(typed({}), 'name', true)
    expect([hiddenOf(typed({})), settingsOf(form, more).hide]).toEqual([HIDDEN_ON_PAGE, [...HIDDEN_ON_PAGE, 'name']])
    // back to what is usual, nothing is written
    expect(settingsOf(form, hiding(more, 'name', false))).toEqual({ sites: ['customs.example'] })
    const none = HIDDEN_ON_PAGE.reduce((draft, kind) => hiding(draft, kind, false), typed({}))
    expect([settingsOf(form, none).hide, hiddenOf(draftOf(form, settingsOf(form, none), false))]).toEqual([[], []])
  })
  test('the page says that another administrator has to agree exactly when the Runtime asks for one', () => {
    const all: Settings[] = [
      { sites: ['customs.example'] }, { sites: ['*.customs.example'] }, { sites: ['a.customs.example', '*.a.customs.example'] }, { sites: ['*'] }, { sites: ['customs.example', 'post.example'], inside: ['post.example'] },
      { sites: ['customs.example', 'post.example'], never: ['post.example'] }, { sites: ['customs.example'], hide: [] }, { sites: ['customs.example'], hide: ['name', 'card', 'iban', 'us_ssn', 'email', 'secret'] },
      { sites: ['customs.example'], browser: true }, { sites: ['customs.example'], browser: true, forms: ['customs.example'] }, { search: 'brave', sites: ['customs.example'] }, { search: 'tavily', sites: ['customs.example'], url: 'https://gateway.example/v1' },
      { sites: ['customs.example', 'post.example'], browser: true, sign_ins: { 'customs.example': { name: 'clerk' } } }, { sites: ['customs.example', 'post.example'], browser: true, sign_ins: { 'customs.example': { name: 'other' } } },
      { sites: ['customs.example', 'post.example'], browser: true, sign_ins: { 'customs.example': { name: 'clerk' }, 'post.example': { name: 'clerk' } } },
    ]
    const connection = (settings: Settings) => ({ name: 'the-web', kind: 'web' as const, settings: { sign_in: 'none', ...settings } as never, secret: null, forTests: false })
    for (const before of all) {
      for (const after of all) {
        expect([before, after, webAllowsMore(draftOf(form, before, false), draftOf(form, after, false))]).toEqual([before, after, allowsMore(connection(before), connection(after)).length > 0])
        expect([before, after, leadsElsewhere(before, after)]).toEqual([before, after, otherWay(connection(before), connection(after)).length > 0])
      }
    }
  })
})

describe('a Git server', () => {
  const form = of('git')
  const typed = (values: Draft['values']): Draft => ({ ...emptyDraft(form), values: { repositories: 'house/shop', ...values } })
  test('the address is asked at once where the server is one of the company, and stands below the others where it has one', () => {
    const placesOf = (values: Draft['values'], where: 'first' | 'more') => fieldsOfPlace(form).map(({ name }) => name).filter((name) => wordsOfKind('git').stands!(name, typed(values)) === where)
    // what is always needed stands there anyway
    expect(placesOf({ server: 'github' }, 'first')).toEqual(['branches', 'never'])
    expect(placesOf({ server: 'other' }, 'first')).toEqual(['url', 'branches', 'never'])
    expect([lacksAddress(typed({ server: 'azure_devops' })), lacksAddress(typed({ server: 'azure_devops', url: 'https://dev.azure.example/house' })), lacksAddress(typed({ server: 'gitlab' }))]).toEqual([true, false, false])
  })
  test('what a push never holds is what the Runtime says, until somebody chooses', () => {
    expect([...NOT_IN_CODE_ON_PAGE].sort()).toEqual([...USUALLY_NOT_IN_CODE].sort())
    const more = hiding(typed({ server: 'github' }), 'email', true, NOT_IN_CODE_ON_PAGE)
    expect([hiddenOf(typed({}), NOT_IN_CODE_ON_PAGE), settingsOf(form, more).hide]).toEqual([NOT_IN_CODE_ON_PAGE, [...NOT_IN_CODE_ON_PAGE, 'email']])
    expect(settingsOf(form, hiding(more, 'email', false, NOT_IN_CODE_ON_PAGE))).toEqual({ server: 'github', repositories: ['house/shop'], sign_in: 'token' })
  })
  test('the page says that another administrator has to agree exactly when the Runtime asks for one', () => {
    const base = { server: 'github', repositories: ['house/shop'] }
    const all: Settings[] = [
      base, { ...base, repositories: ['House/Shop'] }, { ...base, repositories: ['house/*'] }, { ...base, repositories: ['house/shop', 'tools/site'] }, { ...base, repositories: ['*'] }, { ...base, repositories: ['tools/*'] },
      { ...base, branches: 'agent/shop/' }, { ...base, branches: 'bot/' }, { ...base, never: ['*.pem'] }, { ...base, never: ['*.pem', 'infra/'] }, { ...base, hide: [] }, { ...base, hide: ['secret', 'name', 'card', 'iban', 'us_ssn'] },
      { ...base, server: 'gitlab' }, { ...base, url: 'https://git.house.example' }, { ...base, sign_in: 'token' }, { ...base, sign_in: 'none' }, { ...base, sign_in: { basic: { user: 'agents' } } }, { ...base, sign_in: { basic: { user: 'other' } } },
      { ...base, sign_in: { app: { app_id: '4711', installation_id: '15' } } }, { ...base, sign_in: { app: { app_id: '4712', installation_id: '15' } } }, { ...base, tls: 'verify', at_once: 3 },
    ]
    const connection = (settings: Settings) => ({ name: 'code', kind: 'git' as const, settings: settings as never, secret: null, forTests: false })
    for (const before of all) {
      expect([before, gitSettingsProblem(before)]).toEqual([before, null])
      for (const after of all) {
        expect([before, after, gitAllowsMore(draftOf(form, before, false), draftOf(form, after, false))]).toEqual([before, after, allowsMore(connection(before), connection(after)).length > 0])
        expect([before, after, leadsElsewhere(before, after, 'git')]).toEqual([before, after, otherWay(connection(before), connection(after)).length > 0])
      }
    }
  })
})

describe('a ready system', () => {
  for (const app of Object.values(APPS)) {
    test(app.id, () => {
      const form = formOfApp(of('app'), app)
      expect(waysOf(form)).toEqual([...waysOfApp(app)].toSorted((a, b) => waysOf(form).indexOf(a) - waysOf(form).indexOf(b)))
      for (const language of ['en', 'de'] as const) expect(lacking(form, wordsOfApp(app, language), waysOf(form).map((way) => ({ ...emptyDraft(form), way })))).toEqual([])
      for (const way of waysOfApp(app)) {
        const settings = { ...exampleSettings(app, way) } as Settings
        expect(appSettingsProblem(settings)).toBeNull()
        const shown = draftOf(form, settings, false)
        expect([shown.way, [...problemsOf(form, shown)], settingsOf(form, shown)]).toEqual([way, [], settings])
        // the bot of a channel has its key there, and who needs no account has none
        expect(partsIn(form, shown).length > 0).toBe(way !== 'channel' && way !== 'none')
      }
      // a new one knows which system it is for before anybody has typed something
      expect(settingsOf(form, draftForApp(form, app))).toMatchObject({ app: app.id })
    })
  }
})

test('what these words do not know has its own name there', () => {
  expect([wayWords('later').label, fieldWords('allow.later').label, partWords({ name: 'later', isLong: false }).label]).toEqual([null, null, null])
})
