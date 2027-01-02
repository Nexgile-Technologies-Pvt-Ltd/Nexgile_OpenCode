import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ConfigError, KNOWN_VARIABLES, loadConfig, SECRET_VARIABLES, TEST_DUMMY_DATABASE_URL, TEST_MASTER_KEY } from './config.ts'
import { meantBy, slipIn } from './config-slips.ts'

const TOKEN = 'metrics-token-0123456789abcdef'
const NEEDED = { NEXGILE_ENV: 'development', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }
function told(env: Record<string, string | undefined>): string[] {
  try {
    loadConfig({ ...NEEDED, ...env })
    return []
  } catch (error) {
    if (error instanceof ConfigError) return [...error.problems]
    throw error
  }
}
const NAME = 'PLATFORM_METRICS_TOKEN'

describe('what is written wrongly around a value', () => {
  test('one line break at the end is nobody\'s secret: it is taken away, as from the file of a secret', () => {
    for (const end of ['\n', '\r\n']) expect(loadConfig({ ...NEEDED, [NAME]: TOKEN + end }).metricsToken).toBe(TOKEN)
  })

  test.each([
    ['a space before it', ` ${TOKEN}`, 'begins or ends with a space'], ['a space behind it', `${TOKEN} `, 'begins or ends with a space'], ['two line breaks', `${TOKEN}\n\n`, 'begins or ends with a space or a line break'],
    ['a space that does not break', `${TOKEN}\u00A0`, 'begins or ends with a space'], ['a mark of the byte order inside', `${TOKEN}\uFEFF${TOKEN}`, 'U+FEFF, at place 31'], ['a space without a width', `${TOKEN}\u200B`, 'U+200B'],
    ['straight marks', `"${TOKEN}"`, 'quotation marks'], ['single marks', `'${TOKEN}'`, 'quotation marks'], ['English marks', `“${TOKEN}”`, 'quotation marks'], ['German marks', `„${TOKEN}“`, 'quotation marks'], ['French marks', `«${TOKEN}»`, 'quotation marks'],
    ['marks and a line break', `"${TOKEN}"\n`, 'quotation marks'], ['a variable of a shell', '${SHOP_TOKEN}', 'placeholder'], ['one of Kubernetes', '$(SHOP_TOKEN)', 'placeholder'], ['one of Helm', '{{ .Values.token }}', 'placeholder'], ['one with a default', '${SHOP_TOKEN:-none}', 'placeholder'],
    ['a word in an example', 'changeme', 'nobody has filled it in'], ['another one', '<your token>', 'nobody has filled it in'], ['a third one', 'REPLACE_ME', 'nobody has filled it in'], ['dots', '...', 'nobody has filled it in'],
    ['its own name', `${NAME}=${TOKEN}`, 'its own name'], ['a remark', `${TOKEN} # since May`, 'a remark'],
  ])('a secret with %s stops the service at its start, and what is told has nothing of it', (_what, value, words) => {
    const problems = told({ [NAME]: value })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toStartWith(`${NAME}: `)
    expect(problems[0]).toContain(words)
    expect(problems[0]).not.toContain('0123456789')
  })

  test('every secret is looked at, and a secret that only looks odd is left alone', () => {
    for (const name of SECRET_VARIABLES) expect(slipIn(name, `"${TOKEN}"`)).toContain('quotation marks')
    for (const good of ['a"b', '"a', "it's", 'a{b}c', 'a$b$(c', '$2b$10$abcdefghijk', '<a', 'a b', 'x'.repeat(32), 'a#b', '#a', 'Grüße', '100%', 'eyJhbGciOi.x.y_-', 'AbC=+/==', '\\n']) expect(slipIn(NAME, good)).toBeNull()
  })

  test('other settings lose the spaces around them, and nothing else is changed in them', () => {
    const config = loadConfig({ ...NEEDED, PLATFORM_PORT: ' 4100\n', PLATFORM_PUBLIC_URL: '\thttps://app.shop.example ', PLATFORM_EMAIL_FROM: ' "Shop, Studio" <studio@shop.example> ' })
    expect([config.port, config.publicUrl, config.email.from]).toEqual([4100, 'https://app.shop.example', '"Shop, Studio" <studio@shop.example>'])
  })

  test('the name of a machine has no sign that no name has; one from another alphabet, a number and a list are fine', () => {
    for (const wrong of ['https://app.shop.example;', 'https://app.shop.example;/x', "https://app.shop'.example", 'https://a.example,https://b.example;']) expect(slipIn('PLATFORM_ALLOWED_ORIGINS', wrong)).toContain('the name of the machine')
    for (const good of ['https://büro.example', 'https://[::1]:8443', 'http://127.0.0.1:4100', 'https://a.example, https://b.example', 'http://api_one:8080/a;b']) expect(slipIn('PLATFORM_ALLOWED_ORIGINS', good)).toBeNull()
  })

  test('a certificate keeps its lines, and its quotation marks are told', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n\n'
    expect(slipIn('GITHUB_APP_PRIVATE_KEY', pem)).toBeNull()
    expect(slipIn('GITHUB_APP_PRIVATE_KEY', `"${pem}"`)).toContain('quotation marks')
  })
})

describe('a name with a typing mistake', () => {
  test.each([
    ['DATABSE_URL', 'DATABASE_URL'], ['DATABASE_SYSTEM_ULR', 'DATABASE_SYSTEM_URL'], ['DATABASE_POOLMAX', 'DATABASE_POOL_MAX'], ['RUNER_PROVIDER', 'RUNNER_PROVIDER'], ['GOOGLE_OAUTH_CLIENTID', 'GOOGLE_OAUTH_CLIENT_ID'],
    ['GITHUB_APP_PRIVTE_KEY', 'GITHUB_APP_PRIVATE_KEY'], ['NEXGILE_CLUOD', 'NEXGILE_CLOUD'], ['MCP_ALLOWED_ORIGIN', 'MCP_ALLOWED_ORIGINS'], ['NEXGILE_OTEL_ENABLE', 'NEXGILE_OTEL_ENABLED'], ['mcp_allowed_origins', 'MCP_ALLOWED_ORIGINS'],
  ])('%s', (wrong, meant) => {
    expect(told({ [meant]: undefined, [wrong]: 'x' })).toContain(`${wrong}: platform-api has no setting of this name; do you mean ${meant}?`)
  })

  test('those that begin as ours do are told in any case, with the one that was meant', () => {
    expect(told({ PLATFORM_METRICS_TOKN: 'x', OBJECT_STORAGE_BUKCET: 'x', PLATFORM_SOMETHING_ELSE: 'x' })).toEqual([
      'PLATFORM_METRICS_TOKN is not a platform-api setting (check the name; do you mean PLATFORM_METRICS_TOKEN?)', 'PLATFORM_SOMETHING_ELSE is not a platform-api setting (check the name)', 'OBJECT_STORAGE_BUKCET is not an object storage setting (check the name; do you mean OBJECT_STORAGE_BUCKET?)',
    ])
  })

  test('nobody is asked about a name whose right one is there too, or that belongs to another program', () => {
    expect(told({ DATABASE_URL2: 'x' })).toEqual([])
    const ofOthers = [
      'PATH', 'HOSTNAME', 'HOME', 'https_proxy', 'http_proxy', 'HTTP_PROXY', 'no_proxy', 'NODE_ENV', 'BUN_INSTALL', 'KUBERNETES_SERVICE_HOST', 'KUBERNETES_PORT_443_TCP', 'AWS_REGION', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'ECS_CONTAINER_METADATA_URI_V4',
      'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_FEDERATED_TOKEN_FILE', 'OCI_RESOURCE_PRINCIPAL_VERSION', 'FLY_APP_NAME', 'FLY_MACHINE_ID', 'FLY_REGION', 'FLY_PRIVATE_IP', 'PRIMARY_REGION', 'GITHUB_TOKEN',
      'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_ACTIONS', 'RUNNER_OS', 'RUNNER_TEMP', 'RUNNER_TOOL_CACHE', 'RUNNER_ARCH', 'RUNNER_NAME', 'RUNNER_ENVIRONMENT', 'POSTGRES_PASSWORD', 'PGHOST', 'PGSSLROOTCERT', 'SSL_CERT_FILE', 'OTEL_LOG_LEVEL', 'OTEL_TRACES_SAMPLER', 'MCP_TIMEOUT',
    ]
    expect(ofOthers.map((name) => [name, meantBy(name, KNOWN_VARIABLES)] as const).filter(([name, meant]) => meant !== null && !KNOWN_VARIABLES.includes(name))).toEqual([])
  })

  /** A name that our own files give this service, and that it took for a mistake, would stop an installation at its next update. */
  test('no name in the files of our own installations is taken for a mistake', () => {
    const infra = resolve(import.meta.dir, '../../../infra')
    const files = ['single-customer/compose.yaml', 'single-customer/platform.env.example', 'single-customer/dotenv.example', 'compose.yaml', '.env.example', ...readdirSync(`${infra}/fly`, { recursive: true }).map((file) => `fly/${String(file)}`).filter((file) => file.endsWith('.toml')),
      ...readdirSync(`${infra}/tofu`, { recursive: true }).map((file) => `tofu/${String(file)}`).filter((file) => /\.(tf|json)$/.test(file) && !file.includes('.terraform'))]
    const names = new Set(files.flatMap((file) => [...readFileSync(`${infra}/${file}`, 'utf8').matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g)].map((found) => found[0])))
    expect(names.size).toBeGreaterThan(200)
    expect([...names].map((name) => [name, KNOWN_VARIABLES.includes(name) ? null : meantBy(name, KNOWN_VARIABLES)] as const).filter(([, meant]) => meant !== null)).toEqual([])
  })
})

describe('everything at once', () => {
  test('what two readers find is told together, and nothing of what only follows from it', () => {
    const problems = told({ NEXGILE_ENV: 'production', NEXGILE_CLOUD: 'aws', PLATFORM_PORT: 'http', PLATFORM_METRICS_TOKEN: '"x"', PLATFORM_PUBLIC_URL: 'http://app.shop.example', PLATFORM_LOG_FORMAT: 'pretty' })
    expect(problems.filter((one) => one.includes(NAME))).toEqual([`${NAME}: stands in quotation marks, and they would be a part of it; take them away`])
    expect(problems.filter((one) => one.startsWith('PLATFORM_PORT: '))).toHaveLength(1)
    expect(problems).toContain('PLATFORM_PUBLIC_URL: must be https in production')
    expect(problems.join('\n')).toContain('DATABASE_SYSTEM_URL: required in production')
  })

  test('a wrong environment or cloud comes first: what the others have to be follows from it', () => {
    expect(told({ NEXGILE_ENV: 'prod', PLATFORM_PORT: 'x' }).map((one) => one.split(':')[0])).toEqual(['NEXGILE_ENV', 'PLATFORM_PORT'])
  })
})

describe('the telemetry', () => {
  const ON = { NEXGILE_OTEL_ENABLED: '1' }
  test.each([
    [{ NEXGILE_OTEL_ENABLED: 'enabled' }, 'NEXGILE_OTEL_ENABLED: must be 1 or 0'], [ON, 'OTEL_EXPORTER_OTLP_ENDPOINT: required'], [{ ...ON, OTEL_EXPORTER_OTLP_ENDPOINT: 'collector:4318' }, 'OTEL_EXPORTER_OTLP_ENDPOINT: must be an http or https address'],
    [{ ...ON, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' }, 'OTEL_EXPORTER_OTLP_PROTOCOL: must be http/protobuf or http/json'],
  ])('%j would send nothing, and that is told at the start', (env, words) => {
    const problems = told(env as Record<string, string>)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(words)
  })

  test('off, and on with an address, are fine', () => {
    for (const env of [{ NEXGILE_OTEL_ENABLED: 'off', OTEL_EXPORTER_OTLP_ENDPOINT: 'x' }, { ...ON, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json' }]) expect(told(env)).toEqual([])
  })
})

describe('what two settings do together, and what a file has to be', () => {
  const SAME = 'PLATFORM_INTERNAL_PORT: must not be the same as PLATFORM_PORT (requests from outside would reach the internal listener)'
  const ports = (host: string, internalHost: string, internalPort = '8080') => told({ PLATFORM_HOST: host, PLATFORM_PORT: '8080', PLATFORM_INTERNAL_HOST: internalHost, PLATFORM_INTERNAL_PORT: internalPort })

  test('the two listeners never share a port of the same machine', () => {
    for (const [host, internalHost] of [['127.0.0.1', '127.0.0.1'], ['0.0.0.0', '10.0.0.7'], ['10.0.0.7', '::'], ['0.0.0.0', '0.0.0.0']] as const) expect(ports(host, internalHost)).toEqual([SAME])
    expect(ports('10.0.0.7', '10.0.1.7')).toEqual([])
    expect(ports('0.0.0.0', '0.0.0.0', '8081')).toEqual([])
    expect(told({ PLATFORM_PORT: '0', PLATFORM_INTERNAL_PORT: '0' })).toEqual([])
  })

  test('a file with the authorities of the company is there, and has a certificate in it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'config-slips-'))
    try {
      const path = join(dir, 'company.pem')
      expect(told({ NODE_EXTRA_CA_CERTS: path })).toEqual(['NODE_EXTRA_CA_CERTS: cannot read the file (ENOENT)'])
      writeFileSync(path, 'x')
      expect(told({ NODE_EXTRA_CA_CERTS: path })).toEqual(['NODE_EXTRA_CA_CERTS: the file has no certificate in it (PEM, with the line -----BEGIN CERTIFICATE-----)'])
      writeFileSync(path, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
      expect(told({ NODE_EXTRA_CA_CERTS: path })).toEqual([])
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  test('the address of the database: a password with the signs of an address is told with how to write it, and nothing of it', () => {
    for (const password of ['a/b', 'a#b', 'a?b', '50%off', 'a%zz']) {
      const problems = told({ DATABASE_URL: `postgres://studio:made-up-${password}@db.shop.example:5432/studio` })
      expect(problems).toEqual(['DATABASE_URL: cannot be read as an address; a sign such as / # ? % or @ in the password is written as in every address (%2F %23 %3F %25 %40)'])
    }
    expect(told({ DATABASE_URL: 'mysql://studio@db.shop.example/studio' })).toEqual(['DATABASE_URL: must be a postgres:// URL'])
  })
})
