/** The form of a page for a connection is made from the schema that checks the settings of its kind. */
import { partsFor, partsOfKind } from '@nexgile/agent-connectors/secrets'
import { describe, expect, test } from 'bun:test'
import { WorkerSettingsSchema } from '../../workers/index.ts'
import { appSettingsProblem, appSettingsSchema } from '../app/index.ts'
import { describe as described, type Described, type FormField } from '../form-fields.ts'
import { type ConnectionForm, connectionForms, formsOfArea } from '../forms.ts'
import { httpSettingsProblem, HttpSettingsSchema } from '../http/index.ts'
import { McpSettingsSchema } from '../mcp/index.ts'
import { serviceNowSettingsProblem, ServiceNowSettingsSchema } from '../servicenow/index.ts'
import { problemIn } from '../settings.ts'
import { sharePointSettingsProblem, SharePointSettingsSchema } from '../sharepoint/index.ts'
import { webSettingsProblem, WebSettingsSchema } from '../web/index.ts'
import { sftpSettingsProblem, SftpSettingsSchema } from '../sftp/index.ts'
import { gitSettingsProblem, GitSettingsSchema } from '../git/index.ts'
import { settingsProblem, SqlSettingsSchema } from '../sql/index.ts'

const formsOf = (kind: ConnectionForm['kind']): ConnectionForm[] => connectionForms().forms.filter((one) => one.kind === kind)
const httpForm = (): ConnectionForm => formsOf('http')[0]!

const FILLED: Record<string, unknown> = {
  url: 'https://ledger.example.com/api', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', openapi: '/openapi.json', test_path: '/invoices?limit=1', header: 'X-Key', token_url: 'https://login.example.com/token', authorize_url: 'https://login.example.com/authorize',
  service: 'execute-api', region: 'eu-central-1', role: 'arn:aws:iam::123456789012:role/agents', external_id: 'from-the-owner', sts_url: 'https://sts.eu-central-1.amazonaws.com', over: '{body}', value: 'sha256={signature}', headers: { 'X-Time': '{time}' }, claims: { scope: 'orders' },
}
const valueOf = ({ name, type, choices, least, fields }: FormField): unknown =>
  FILLED[name] ?? (type === 'choice' ? choices![0] : type === 'number' ? least : type === 'yes' ? true : type === 'list' ? ['agents'] : type === 'group' ? filled(fields!) : 'agents')
const filled = (fields: readonly FormField[], leaveOut: string[] = []) => Object.fromEntries(fields.filter(({ name }) => !leaveOut.includes(name)).map((one) => [one.name, valueOf(one)]))

test('over HTTP there is every way to sign in, and one that is filled in is right', () => {
  const { fields, signIn } = httpForm()
  expect(signIn.map(({ way }) => way)).toEqual(['none', 'bearer', 'key_as_user', 'header', 'basic', 'oauth', 'person', 'signed_token', 'aws', 'signed_body', 'soap_header'])
  for (const { way, isOne, fields: own } of signIn) {
    const settingsWith = (some: readonly FormField[], every: readonly FormField[]) => {
      // a signed token stands for the secret of the client, so nobody says where that one is sent
      const given = isOne ? valueOf(some[0]!) : filled(some, ['client_in'])
      return { ...filled(every, way === 'person' || way === 'soap_header' ? ['openapi'] : []), sign_in: some.length === 0 ? way : { [way]: given } }
    }
    expect([way, httpSettingsProblem(settingsWith(own, fields))]).toEqual([way, null])
    // what the form says is needed is enough
    const needed = (some: readonly FormField[]) => some.filter(({ isRequired }) => isRequired)
    expect([way, httpSettingsProblem(settingsWith(needed(own), needed(fields)))]).toEqual([way, null])
    if (way !== 'none') expect(partsFor(settingsWith(needed(own), [])).length).toBeGreaterThan(0)
  }
})

test('the machine of the Runtime is no choice of a page', () => {
  const aws = httpForm().signIn.find(({ way }) => way === 'aws')!
  expect(aws.fields.map(({ name, type, isRequired }) => `${name} ${type}${isRequired ? ' !' : ''}`)).toEqual(['service text !', 'region text !', 'role text', 'external_id text', 'sts_url text'])
})

test('a field with fields of its own, one with names and values, and one that is there or not', () => {
  const { fields, signIn } = httpForm()
  expect(fields.map(({ name, type }) => `${name} ${type}`)).toEqual(['url text', 'client_certificate yes', 'tls choice', 'ca long_text', 'openapi text', 'test_path text', 'at_once number', 'per_second number', 'per_day number', 'number_header text'])
  const signed = signIn.find(({ way }) => way === 'oauth')!.fields.find(({ name }) => name === 'signed')!
  expect(signed).toMatchObject({ type: 'group', isRequired: false })
  expect(signed.fields!.map(({ name, type }) => `${name} ${type}`)).toEqual(['algorithm choice', 'key_id text', 'issuer text', 'subject text', 'audience text', 'seconds number', 'claims words', 'certificate_as choice', 'as choice'])
})

test('what the page writes for Microsoft Entra is right, with a secret and with a certificate', () => {
  const { token_url, signed } = connectionForms().entra
  const client = { token_url: token_url.replace('{tenant}', 'acme.example'), client_id: 'agents', scope: 'https://ledger.example.com/.default' }
  for (const given of [client, { ...client, signed }]) expect(httpSettingsProblem({ url: 'https://ledger.example.com', sign_in: { oauth: given } })).toBeNull()
  expect(partsFor({ sign_in: { oauth: { ...client, signed } } }).filter(({ isRequired }) => isRequired).map(({ name }) => name)).toEqual(['certificate'])
})

test('a field says what holds when nobody chooses, and that is one of its choices or lies inside of its bounds', () => {
  const { fields, signIn } = httpForm()
  const all = (some: readonly FormField[], place: string): Array<[string, FormField]> => some.flatMap((field) => [[`${place}${field.name}`, field] as [string, FormField], ...all(field.fields ?? [], `${place}${field.name}.`)])
  const usual = [...all(fields, ''), ...signIn.flatMap(({ way, fields: own }) => all(own, `${way}.`))].filter(([, field]) => field.usual !== undefined)
  expect(Object.fromEntries(usual.map(([place, field]) => [place, field.usual]))).toEqual({
    tls: 'verify', 'oauth.client_in': 'header', 'oauth.signed.seconds': 300, 'person.client_in': 'header', 'signed_token.seconds': 300,
    'signed_body.digest': 'sha256', 'signed_body.written': 'hex', 'signed_body.key_is': 'text', 'signed_body.time_as': 'seconds', 'soap_header.password_as': 'digest',
  })
  for (const [, { usual: value, choices, least = 0, most = 0 }] of usual) expect(typeof value === 'string' ? choices!.includes(value) : value! >= least && value! <= most).toBe(true)
})

/** Every field that a schema knows, by its place. What stands behind a name that somebody gives is `*`. */
function placesOf({ properties, additionalProperties, items, anyOf, oneOf, enum: words, const: only }: Described, place = ''): string[] {
  const inside = (name: string, one: Described): string[] => [`${place}${name}`, ...placesOf(one, `${place}${name}.`)]
  return [
    ...Object.entries(properties ?? {}).flatMap(([name, one]) => inside(name, one)),
    ...(additionalProperties && additionalProperties.properties ? placesOf(additionalProperties, place) : []),
    ...(place.endsWith('sign_in.') ? [...(words ?? []), ...(typeof only === 'string' ? [only] : [])].map((way) => `${place}${way}`) : []),
    ...[...(anyOf ?? []), ...(oneOf ?? [])].flatMap((one) => placesOf(one, place)),
    ...(items ? placesOf(items, place) : []),
  ]
}
const placesIn = (fields: readonly FormField[], place = ''): string[] => fields.flatMap(({ name, fields: own = [] }) => [`${place}${name}`, ...placesIn(own, `${place}${name}.`)])
const placesOfForm = ({ fields, account, signIn }: ConnectionForm): string[] => [
  ...placesIn([...fields, ...account]),
  ...(signIn.length > 0 ? ['sign_in'] : []),
  ...signIn.flatMap(({ way, isOne, isBeside, fields: own }) => [`sign_in.${way}`, ...(isOne ? [] : placesIn(own, isBeside ? '' : `sign_in.${way}.`))]),
]

describe('a page can set up every kind completely', () => {
  const SCHEMAS = { http: HttpSettingsSchema, servicenow: ServiceNowSettingsSchema, sharepoint: SharePointSettingsSchema, sftp: SftpSettingsSchema, git: GitSettingsSchema, mcp: McpSettingsSchema, app: appSettingsSchema(), web: WebSettingsSchema, worker: WorkerSettingsSchema }
  /** What a page does not ask for, and why. */
  const LEFT_OUT: Partial<Record<string, string[]>> = {
    // the Runtime as its own machine: only whoever runs the machine says that
    http: ['sign_in.aws.access'],
    // from the description of the system, which the page shows
    app: ['app', 'fields', 'only'],
    // a card of its own on the page
    git: ['hide'],
    web: ['hide'],
  }
  test.each(Object.entries(SCHEMAS))('%s: each field and each way of the settings is in the form', (kind, schema) => {
    const [form] = formsOf(kind as keyof typeof SCHEMAS)
    expect([...new Set([...placesOfForm(form!), ...(LEFT_OUT[kind] ?? [])])].sort()).toEqual([...new Set(placesOf(described(schema)))].sort())
  })
  test('sql: the same for each system', () => {
    const systems = described(SqlSettingsSchema).oneOf!
    expect(formsOf('sql').map(({ system }) => system!.id).sort()).toEqual(systems.map(({ properties }) => String(properties!.system!.const)).sort())
    for (const one of systems) {
      const form = formsOf('sql').find(({ system }) => system!.id === one.properties!.system!.const)!
      const own = placesOfForm(form)
      // where there is only one way, nothing names it
      if (one.properties!.sign_in === undefined) expect(form.signIn).toEqual([{ way: 'password', isOne: false, isUsual: true, fields: [] }])
      expect([...new Set(own)].filter((place) => one.properties!.sign_in !== undefined || !place.startsWith('sign_in')).concat('system').sort()).toEqual([...new Set(placesOf(one))].sort())
    }
  })
  test('there is a form for each kind that the settings file knows', () => {
    expect([...new Set(connectionForms().forms.map(({ kind }) => kind))].sort()).toEqual(['app', 'document_system', 'git', 'http', 'mcp', 'servicenow', 'sftp', 'sharepoint', 'sql', 'web', 'worker'])
  })
})

describe('a form that is filled in is right', () => {
  const some = (form: ConnectionForm, values: Record<string, unknown>, way: ConnectionForm['signIn'][number], isWhole: boolean) => {
    const of = (fields: readonly FormField[]) => Object.fromEntries(fields.filter(({ isRequired }) => isWhole || isRequired).map((one) => [one.name, values[one.name] ?? valueOf(one)]))
    const given = way.isOne ? (way.fields[0]!.choices?.[0] ?? valueOf(way.fields[0]!)) : of(way.fields)
    return { ...of(form.fields), ...of(form.account), ...(!way.isUsual && { sign_in: way.isBeside || way.fields.length === 0 ? way.way : { [way.way]: given } }), ...(way.isBeside && of(way.fields)) }
  }
  test('each Git server, with a token, with an account, with an app and without anything', () => {
    const [form] = formsOf('git')
    for (const server of ['github', 'gitlab', 'bitbucket', 'bitbucket_server', 'azure_devops', 'other']) {
      const values = { server, url: 'https://git.acme.test', repositories: ['acme/shop'], branches: 'agent/', never: ['*.pem'], author_email: 'agents@acme.test', app_id: '4711', installation_id: '15', user: 'agents' }
      for (const way of form!.signIn) {
        const settings = some(form!, values, way, true)
        const problem = gitSettingsProblem(settings)
        // only one of them has such apps
        expect([server, way.way, way.way === 'app' && server !== 'github' ? problem?.includes('Only GitHub') : problem]).toEqual([server, way.way, way.way === 'app' && server !== 'github' ? true : null])
        expect(partsOfKind('git', settings).map(({ name }) => name)).toEqual(({ token: ['token'], basic: ['password'], app: ['key'], none: [] } as Record<string, string[]>)[way.way]!)
      }
    }
  })
  test('a server for files, with a password and with a key', () => {
    const [form] = formsOf('sftp')
    const values = { host: 'files.acme.test', port: 2222, user: 'agents', host_key: `SHA256:${'A'.repeat(43)}`, next_host_key: `SHA256:${'B'.repeat(43)}`, folder: '/claims', done_sign: '{stem}.ok', unfinished: ['.part', '.writing'], quiet_seconds: 120 }
    for (const way of form!.signIn) {
      for (const isWhole of [true, false]) {
        const settings = some(form!, values, way, isWhole)
        expect([way.way, settings.sign_in, sftpSettingsProblem(settings)]).toEqual([way.way, way.isUsual ? undefined : way.way, null])
        expect(partsOfKind('sftp', settings).map(({ name }) => name)).toEqual(way.way === 'key' ? ['private_key', 'private_key_password'] : ['password'])
      }
    }
    // what a person has to give is what the settings need
    expect([...form!.fields, ...form!.account].filter(({ isRequired }) => isRequired).map(({ name }) => name).sort()).toEqual(['folder', 'host', 'host_key', 'user'])
  })
  test('ServiceNow, SharePoint and MCP servers', () => {
    const KINDS = [
      ['servicenow', serviceNowSettingsProblem, { url: 'https://acme.service-now.com', attempt_column: 'correlation_id' }],
      ['sharepoint', sharePointSettingsProblem, { url: 'https://graph.microsoft.com/v1.0', sites: ['https://example.sharepoint.com/sites/handbook'], scope: 'offline_access Sites.ReadWrite.All', files: { folder: 'https://example.sharepoint.com/sites/handbook/Shared%20Documents', may_write: true } }],
      ['mcp', (settings: unknown) => problemIn(McpSettingsSchema, settings), { pass_on: ['x-tenant'], issuer: 'https://login.example.com', resource: 'https://ledger.example.com/api' }],
    ] as const
    for (const [kind, problem, values] of KINDS) {
      const [form] = formsOf(kind)
      for (const way of form!.signIn) {
        for (const isWhole of [true, false]) {
          // without a permission to read, SharePoint finds nothing, and the schema says so by itself
          // and one to write only where files are put
          const settings = kind === 'sharepoint' ? { ...(!isWhole && { files: values.files }), ...some(form!, values, way, isWhole), sign_in: { person: { ...(some(form!, values, way, true).sign_in as any).person } } } : some(form!, values, way, isWhole)
          expect([kind, way.way, isWhole, problem(settings)]).toEqual([kind, way.way, isWhole, null])
          if (way.way !== 'none') expect(partsOfKind(kind, settings).length).toBe(1)
        }
      }
    }
  })
  test('the web: only a search needs a key, and each site where an agent signs in a password', () => {
    const [form] = formsOf('web')
    expect(form!.signIn).toEqual([])
    const values: Record<string, unknown> = { search: 'openai', url: 'https://search.example.com/v1', sites: ['*.example.com', 'customs.example.net'], never: ['old.example.com'], inside: ['wiki.example.com'], forms: ['customs.example.net'], sign_ins: { 'customs.example.net': { name: 'clerk' } }, country: 'DE', language: 'de', packages: { npm: { address: 'https://registry.npmjs.org', only: ['left-pad'], login: { name: 'robot' } } } }
    const whole = Object.fromEntries(form!.fields.map((one) => [one.name, values[one.name] ?? valueOf(one)]))
    expect(webSettingsProblem(whole)).toBeNull()
    expect(webSettingsProblem({ sites: ['customs.example.net'] })).toBeNull()
    expect([partsOfKind('web', whole), partsOfKind('web', { sites: ['customs.example.net'] })]).toEqual([[{ name: 'key', isRequired: true, isLong: false }, { name: 'customs.example.net', isRequired: true, isLong: false }, { name: 'packages.npm', isRequired: true, isLong: false }], []])
  })
  test('without a browser nobody is asked about one, without computers not about the sign-ins of their agents, and nothing else is missing', () => {
    const goneFrom = (hasBrowser: boolean, hasWorkbench = true) => {
      const [whole, less] = [connectionForms(), formsOfArea({ hasFiles: true, hasBrowser, hasKnowledge: true, hasApps: true, hasComputers: false, hasWorkbench })]
      return whole.forms.flatMap(({ kind, fields }, at) => fields.filter(({ name }) => !less.forms[at]!.fields.some((one) => one.name === name)).map(({ name }) => `${kind}.${name}`))
    }
    expect(goneFrom(true, false)).toEqual(['web.sign_ins', 'web.programs', 'web.packages'])
    expect([goneFrom(false), goneFrom(true)]).toEqual([['web.browser', 'web.forms', 'web.sign_ins'], ['web.sign_ins']])
  })
  test('without its part nobody is asked about a system that is no database, and each database is still there', () => {
    const systemsOf = (hasApps: boolean) => formsOfArea({ hasFiles: false, hasBrowser: false, hasKnowledge: false, hasApps, hasComputers: false, hasWorkbench: false }).forms.flatMap(({ kind, system }) => (kind === 'sql' ? [system!.id] : []))
    expect(systemsOf(true).filter((one) => !systemsOf(false).includes(one))).toEqual(['salesforce', 'sap', 'servicenow', 'dynamics'])
    expect(systemsOf(false)).toEqual(['postgresql', 'sqlserver', 'oracle', 'mysql', 'mariadb', 'snowflake', 'databricks', 'bigquery', 'redshift', 'mongodb', 'dynamodb'])
  })
  /** Of the secret of a way, where it is not called like the way. */
  const FIRST_PART: Record<string, string> = { oauth: 'client_secret', key_pair: 'private_key', access_key: 'access_key_id', kerberos: 'machine' }
  test('databases: the certificate is a way of its own, and the usual way is not written', () => {
    const values = { host: 'db.acme.test', port: 5000, database: 'orders', user: 'reads', tls: 'verify', time_zone: 'Europe/Berlin', person_setting: 'app.person' }
    const own: Record<string, object> = { sap: { services: '/sap/opu/odata/sap/API_SALES_ORDER_SRV', client: '100', language: 'de' }, dynamics: { sign_in_url: 'https://login.acme.test' }, dynamodb: { role: 'arn:aws:iam::123456789012:role/asks', region: 'eu-central-1', sts_url: 'https://sts.acme.test' }, mongodb: { srv: false }, sqlserver: { sign_in_url: 'https://login.acme.test', service_name: 'MSSQLSvc/db.acme.test:1433' }, redshift: { role: 'arn:aws:iam::123456789012:role/asks', region: 'eu-central-1', credentials_url: 'https://redshift.acme.test', sts_url: 'https://sts.acme.test' } }
    for (const form of formsOf('sql')) {
      for (const way of form.signIn) {
        const { workgroup: _, ...settings }: Record<string, unknown> = { system: form.system!.id, ...some(form, { ...values, ...own[form.system!.id] }, way, true) }
        expect([form.system!.id, way.way, settingsProblem(settings)]).toEqual([form.system!.id, way.way, null])
        expect(settings.sign_in).toBe(way.isUsual ? undefined : way.way)
        // the machine of the Runtime has its account by itself, also in its Kerberos realm, and nothing is stored
        expect(partsOfKind('sql', settings).map(({ name }) => name)[0] ?? 'machine').toBe(FIRST_PART[way.way] ?? way.way)
      }
    }
  })
  test('a ready connection with what its description asks for, and a worker with the secrets of its functions', () => {
    const [app] = formsOf('app')
    expect(app!.signIn.map(({ way }) => way)).toEqual(['key', 'channel', 'none', 'program', 'certificate', 'area', 'person', 'service_account'])
    expect(app!.fields.map(({ name, type }) => `${name} ${type}`)).toEqual(['actions list', 'starts list', 'asks_nobody list', 'at_once number', 'per_second number', 'per_day number', 'kept_for_others number', 'number_header text', 'made_up text', 'tls choice', 'ca long_text'])
    expect(appSettingsProblem({ app: 'todoist', ...some(app!, { actions: ['find-tasks'], starts: ['task-finished'], made_up: 'http://127.0.0.1:4154' }, app!.signIn[0]!, true), asks_nobody: undefined, kept_for_others: undefined, ca: undefined })).toBeNull()
    // only what waits for a person in the catalogue can be let go without one
    const github = (asks_nobody: string[]) => appSettingsProblem({ app: 'github', ...some(app!, { actions: ['find-issues', 'publish-release'], starts: ['issue-made'], made_up: 'http://127.0.0.1:4154', asks_nobody }, app!.signIn[0]!, true), kept_for_others: undefined, ca: undefined })
    expect([github(['publish-release']), github(['find-issues'])]).toEqual([null, expect.stringContaining('Nobody is asked before "find-issues" anyway')])
    const [worker] = formsOf('worker')
    expect(worker!.fields).toEqual([{ name: 'functions', type: 'entries', isRequired: false, fields: [{ name: 'secrets', type: 'list', isRequired: true, least: 1, most: 20 }] }])
    const settings = { functions: { 'send-tax': { secrets: ['tax-key'] }, 'look-up': { secrets: ['tax-key', 'map-key'] } } }
    expect(problemIn(WorkerSettingsSchema, settings)).toBeNull()
    expect(partsOfKind('worker', settings)).toEqual([{ name: 'tax-key', isRequired: true, isLong: true }, { name: 'map-key', isRequired: true, isLong: true }])
  })
})
