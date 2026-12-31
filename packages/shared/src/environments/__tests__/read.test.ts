import { describe, expect, test } from 'bun:test'
import { ENVIRONMENT_FILE, ENVIRONMENT_LIMITS } from '../types.ts'
import { commandText, fillVariables, folderInside, isEmptyDescription, isEnvironmentFile, isFeatureAddress, readEnvironment, readOrganisationEnvironment, sameRepository } from '../read.ts'

const DEV = '.devcontainer/devcontainer.json'
const own = (text: string, more: Record<string, string> = {}) => readEnvironment({ [ENVIRONMENT_FILE]: text, ...more }, { path: '/workspaces/shop-demo' })
const dev = (value: unknown, more: Record<string, string> = {}) => readEnvironment({ [DEV]: typeof value === 'string' ? value : JSON.stringify(value), ...more }, { path: '/workspaces/shop-demo' })
const steps = (r: ReturnType<typeof readEnvironment>) => r.description.steps.map((s) => commandText(s.command))

describe('nothing described', () => {
  test('no file: an empty description without problems', () => {
    const r = readEnvironment({})
    expect(r).toMatchObject({ files: [], notes: [], problems: [] })
    expect(isEmptyDescription(r.description)).toBe(true)
    expect(r.description.rebuild).toEqual(['nightly', 'change'])
  })

  test('empty files are empty descriptions, not mistakes', () => {
    expect(own('').problems).toEqual([])
    expect(own('# nothing yet\n').problems).toEqual([])
    expect(dev('').problems).toEqual([])
    expect(dev('{}').problems).toEqual([])
  })
})

describe('.nexgile/environment.yaml', () => {
  test('every field', () => {
    const r = own(`
name: Shop demo
packages: [libpq-dev, imagemagick]
steps:
  - npm ci
  - name: Python tools
    run: pip install --user -r requirements.txt
    folder: ./tools/
    minutes: 10
check: npm test
rebuild: nightly
watch: requirements/*.txt
secrets: [NPM_TOKEN]
variables:
  NODE_ENV: test
  RETRIES: 3
  DEBUG: false
path: ~/.local/tools/bin
ports: [5173, "6006"]
`)
    expect(r.problems).toEqual([])
    expect(r.description).toEqual({
      name: 'Shop demo',
      packages: ['libpq-dev', 'imagemagick'],
      features: [],
      featureOrder: [],
      steps: [
        { label: 'npm ci', command: { line: 'npm ci', strict: true }, folder: '', minutes: 30 },
        { label: 'Python tools', command: { line: 'pip install --user -r requirements.txt', strict: true }, folder: 'tools', minutes: 10 },
      ],
      check: { label: 'npm test', command: { line: 'npm test', strict: true }, folder: '', minutes: 30 },
      variables: { NODE_ENV: 'test', RETRIES: '3', DEBUG: 'false' },
      pathBefore: ['~/.local/tools/bin'],
      pathAfter: [],
      secrets: ['NPM_TOKEN'],
      rebuild: ['nightly'],
      watch: ['requirements/*.txt'],
      ports: [{ port: 5173 }, { port: 6006 }],
      repositories: [],
    })
  })

  test('a step of several lines stays one step', () => {
    expect(steps(own('steps:\n  - |\n    npm ci\n    npm run build\n'))).toEqual(['npm ci\nnpm run build'])
  })

  test.each([
    ['rebuild: never', []],
    ['rebuild: false', []],
    ['rebuild: [nightly, change]', ['nightly', 'change']],
    ['rebuild: change', ['change']],
  ])('%s', (text, when) => {
    const r = own(text)
    expect(r.problems).toEqual([])
    expect(r.description.rebuild).toEqual(when as never)
  })

  test.each([
    ['steps: [{ run: "" }]', 'steps[0]', 1],
    ['name: x\nsteps:\n  - { folder: web }', 'steps[0]', 2],
    ['steps: [{ run: npm ci, folder: ../other }]', 'steps[0].folder', 1],
    ['steps: [{ run: npm ci, folder: /etc }]', 'steps[0].folder', 1],
    ['steps: [{ run: npm ci, minutes: 0 }]', 'steps[0].minutes', 1],
    ['steps: [{ run: npm ci, minutes: 61 }]', 'steps[0].minutes', 1],
    ['steps: [{ run: npm ci, minutes: soon }]', 'steps[0].minutes', 1],
    ['steps: [{ run: npm ci, sudo: true }]', 'steps[0]', 1],
    ['steps: [{ run: npm ci, repository: acme/shop }]', 'steps[0].repository', 1],
    ['steps: 5', 'steps[0]', 1],
    ['check: [npm, test]', 'check', 1],
    ['rebuild: weekly', 'rebuild', 1],
    ['rebuild: [never, nightly]', 'rebuild', 1],
    ['packages: ["libpq-dev; rm -rf /"]', 'packages[0]', 1],
    ['packages: ["--allow-unauthenticated"]', 'packages[0]', 1],
    ['packages: [5]', 'packages[0]', 1],
    ['secrets: [npm-token]', 'secrets[0]', 1],
    ['variables: { PATH: /tmp }', 'variables.PATH', 1],
    ['variables: { NEXGILE_RUNNER_TOKEN: x }', 'variables.NEXGILE_RUNNER_TOKEN', 1],
    ['variables: { "MY-VAR": x }', 'variables.MY-VAR', 1],
    ['variables: { LIST: [1, 2] }', 'variables.LIST', 1],
    ['variables: [A, B]', 'variables', 1],
    ['path: tools/bin', 'path', 1],
    ['path: [3]', 'path', 1],
    ['ports: [0]', 'ports[0]', 1],
    ['ports: [70000]', 'ports[0]', 1],
    ['ports: ["web"]', 'ports[0]', 1],
    ['watch: [../x]', 'watch[0]', 1],
    ['name: [a]', 'name', 1],
    ['from: 3', 'from', 1],
    ['repositories: [acme/shop]', 'repositories', 1],
  ])('%s is a problem with its field and line', (text, field, line) => {
    const r = own(text)
    expect(r.problems.map((p) => [p.file, p.field, p.line])).toEqual([[ENVIRONMENT_FILE, field, line]])
    expect(r.problems[0]!.message.length).toBeGreaterThan(10)
  })

  test('broken YAML names the line', () => {
    const r = own('name: a\nsteps:\n  - "npm ci\ncheck: npm test\n')
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0]!.message).toStartWith('This is not valid YAML')
    expect(r.problems[0]!.line).toBeGreaterThan(2)
  })

  test('a list instead of fields, a key twice, and a bomb of aliases are problems', () => {
    expect(own('- npm ci').problems).toHaveLength(1)
    expect(own('steps: [a]\nsteps: [b]').problems).toHaveLength(1)
    const bomb = `a: &a [x,x,x,x,x,x,x,x,x]\n${'bcdefgh'.split('').map((c, i) => `${c}: &${c} [${Array(9).fill(`*${'abcdefg'[i]}`).join(',')}]`).join('\n')}`
    expect(own(bomb).problems[0]!.message).toStartWith('This is not valid YAML')
  })

  test('a file that is too large is not read', () => {
    expect(own(`# ${'x'.repeat(ENVIRONMENT_LIMITS.fileBytes)}`).problems[0]!.message).toBe('The file is larger than 64 KB')
  })

  test('more steps than allowed', () => {
    const r = own(`steps:\n${'  - "true"\n'.repeat(ENVIRONMENT_LIMITS.steps + 1)}`)
    expect(r.description.steps).toHaveLength(ENVIRONMENT_LIMITS.steps)
    expect(r.problems.map((p) => p.message)).toEqual(['At most 50 steps are allowed'])
  })

  test('a field that nobody knows is noted, and the rest is used', () => {
    const r = own('steps: [npm ci]\nmachines: [large]\n')
    expect(r.problems).toEqual([])
    expect(r.notes).toContainEqual({ file: ENVIRONMENT_FILE, field: 'machines', state: 'not_understood', code: 'unknown' })
  })

  describe('databases (MCH-6)', () => {
    const services = (yaml: string) => own(`services:${yaml}`)
    test('as a list, as names with a version, and with all that can be said of one', () => {
      expect(services(' [postgres, redis]\n').description.services).toEqual({ postgres: {}, redis: {} })
      expect(services(' postgres\n').description.services).toEqual({ postgres: {} })
      expect(services('\n  postgresql: 18\n  mysql: "8.4"\n  valkey:\n').description.services).toEqual({ postgres: { version: '18' }, mysql: { version: '8.4' }, redis: {} })
      expect(services('\n  postgres: true\n  mysql: 8\n  redis: false\n').description.services).toEqual({ postgres: {}, mysql: { version: '8.4' } })
      expect(services('\n  postgres: { version: 16.4, port: 5433, fill: ./db/seed.sql, variables: SHOP_DB }\n').description.services).toEqual({ postgres: { version: '16', port: 5433, fill: 'db/seed.sql', variables: ['SHOP_DB'] } })
    })
    test('it is used, and a description with nothing else is not empty', () => {
      const r = services(' [redis]\n')
      expect(r.notes).toContainEqual({ file: ENVIRONMENT_FILE, field: 'services', state: 'used' })
      expect(isEmptyDescription(r.description)).toBe(false)
      expect(own('services: []\n').description.services).toBeUndefined()
      expect(own('steps: [npm ci]\n').description).not.toHaveProperty('services')
    })
    test('what is wrong is said with its field and line, and none of them is half used', () => {
      const cases: Array<[string, string, string]> = [
        [' [mongo]', 'services', '"mongo" is not one of postgres, mysql, redis'],
        [' [toString]', 'services', '"toString" is not one of'],
        ['\n  postgres: 9.6', 'services.postgres.version', 'There is 18, 17, 16'],
        ['\n  postgres: { image: x }', 'services.postgres', '"image" is not known here'],
        ['\n  postgres: { port: 80 }', 'services.postgres.port', 'from 1024 to 65535'],
        ['\n  postgres: { port: "5432" }', 'services.postgres.port', 'from 1024 to 65535'],
        ['\n  postgres: { fill: ../x.sql }', 'services.postgres.fill', 'inside the repository'],
        ['\n  postgres: { fill: /etc/passwd }', 'services.postgres.fill', 'inside the repository'],
        ['\n  postgres: { version: [16] }', 'services.postgres.version', 'a number, such as 16'],
        ['\n  redis: { variables: [PATH] }', 'services.redis.variables', 'the workspace itself uses'],
        ['\n  redis: { variables: [1] }', 'services.redis.variables', 'is a text'],
        ['\n  redis: { port: 5432 }\n  postgres:', 'services.postgres.port', 'cannot have the same port'],
      ]
      for (const [yaml, field, message] of cases) {
        const r = services(`${yaml}\n`)
        expect(r.problems.map((p) => [p.field, p.message.includes(message), p.line]), yaml).toEqual([[field, true, 1]])
        expect(r.description.services).toBeUndefined()
      }
    })
  })

  test('names of the prototype are ordinary names', () => {
    const r = own('__proto__: { steps: [x] }\nconstructor: 1\nvariables: { __proto__: a, toString: b }\n')
    expect(r.description.steps).toEqual([])
    expect(Object.getPrototypeOf(r.description.variables)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).steps).toBeUndefined()
  })
})

describe('devcontainer.json', () => {
  test('commands in the order of the format, with comments and commas at the end', () => {
    const r = dev(`{
      // our image is used
      "name": "Shop",
      "image": "mcr.microsoft.com/devcontainers/typescript-node:22",
      "postCreateCommand": "npm run build",
      "onCreateCommand": ["npm", "ci", "--no audit"], /* first */
      "updateContentCommand": { "web": "npm run web", "api": ["npm", "run", "api"] },
      "postStartCommand": "npm start",
    }`)
    expect(r.problems).toEqual([])
    expect(r.description.name).toBe('Shop')
    expect(steps(r)).toEqual(["npm ci '--no audit'", 'npm run web & npm run api', 'npm run build'])
    expect(r.description.steps[0]!.command).toEqual({ argv: ['npm', 'ci', '--no audit'] })
    expect(r.notes).toContainEqual({ file: DEV, field: 'image', state: 'not_used', code: 'our_image', detail: 'mcr.microsoft.com/devcontainers/typescript-node:22' })
    expect(r.notes).toContainEqual({ file: DEV, field: 'postStartCommand', state: 'not_used', code: 'each_start' })
  })

  test('commands that are empty are no steps', () => {
    const r = dev({ onCreateCommand: '', updateContentCommand: [], postCreateCommand: {} })
    expect(r.description.steps).toEqual([])
    expect(r.problems).toEqual([])
  })

  test('a command of the wrong kind is a problem', () => {
    expect(dev({ postCreateCommand: 5 }).problems.map((p) => p.field)).toEqual(['postCreateCommand'])
    expect(dev({ postCreateCommand: ['npm', 3] }).problems).toHaveLength(1)
    expect(dev({ postCreateCommand: { a: { b: 'c' } } }).problems).toHaveLength(1)
  })

  test('variables, the folders of PATH and the names of the format', () => {
    const r = dev({
      containerEnv: { ROOT: '${containerWorkspaceFolder}/data', APP: '${localWorkspaceFolderBasename}', FROM_ME: '${localEnv:HOME}', OR: '${localEnv:REGION:eu}' },
      remoteEnv: { PATH: '${containerWorkspaceFolder}/bin:${containerEnv:PATH}:~/late', COPY: '${containerEnv:ROOT}', GONE: null },
    })
    expect(r.problems).toEqual([])
    expect(r.description.variables).toEqual({ ROOT: '/workspaces/shop-demo/data', APP: 'shop-demo', FROM_ME: '', OR: 'eu', COPY: '/workspaces/shop-demo/data' })
    expect(r.description.pathBefore).toEqual(['/workspaces/shop-demo/bin'])
    expect(r.description.pathAfter).toEqual(['~/late'])
  })

  test('a reserved variable is refused, as everywhere else', () => {
    expect(dev({ containerEnv: { HOME: '/tmp/x' } }).problems.map((p) => p.field)).toEqual(['containerEnv.HOME'])
  })

  test('ports and their names', () => {
    const r = dev({ forwardPorts: [3000, '8080', 'db:5432'], portsAttributes: { '3000': { label: 'Web' }, '9999': { label: 'Nothing' } }, appPort: '4000:4001' })
    expect(r.description.ports).toEqual([{ port: 3000, label: 'Web' }, { port: 8080 }, { port: 5432 }, { port: 4001 }])
  })

  test('features, and the order that is asked for', () => {
    const r = dev({
      features: { 'ghcr.io/devcontainers/features/node:1': { version: '20', extra: { a: 1 } }, 'ghcr.io/devcontainers/features/go:1': '1.24', '$(curl x)': {} },
      overrideFeatureInstallOrder: ['ghcr.io/devcontainers/features/go'],
    })
    expect(r.description.features).toEqual([
      { id: 'ghcr.io/devcontainers/features/node:1', options: { version: '20' } },
      { id: 'ghcr.io/devcontainers/features/go:1', options: { version: '1.24' } },
    ])
    expect(r.description.featureOrder).toEqual(['ghcr.io/devcontainers/features/go'])
    expect(r.problems.map((p) => p.message)).toEqual(['This is not the address of a feature'])
  })

  test('the addresses that a feature can have', () => {
    const digest = `sha256:${'a'.repeat(64)}`
    for (const id of ['ghcr.io/a/b/c', 'ghcr.io/a/b/c:1.2.3', 'localhost:5000/a/b:1', `ghcr.io/a/b@${digest}`, 'https://acme.test/x/devcontainer-feature-y.tgz']) expect([id, isFeatureAddress(id)]).toEqual([id, true])
    for (const id of ['node', 'node:1', 'http://acme.test/x.tgz', 'https://acme.test/x.tgz?a=$(id)', 'ghcr.io/a/b c', '-o/x', 'https://a@acme.test/x', 'ghcr.io/a/b@sha256:abc', '/etc/x', `a/${'b'.repeat(300)}`]) expect([id, isFeatureAddress(id)]).toEqual([id, false])
  })

  test('a feature of the repository: its folder is watched, and it stays in the described folder', () => {
    const r = dev({ features: { './tools': { shout: true }, '../ci/setup': {}, './../..': {} } })
    expect(r.description.features).toEqual([{ id: './tools', options: { shout: true }, folder: '.devcontainer/tools' }])
    expect(r.description.watch).toEqual(['.devcontainer/tools/**'])
    expect(r.problems.map((p) => p.message)).toEqual(['The folder of a feature has to be beside this file', 'The folder of a feature has to be beside this file'])
  })

  test('the lock file names the exact version', () => {
    const digest = `sha256:${'0a'.repeat(32)}`
    const features = { 'ghcr.io/devcontainers/features/go:1': {}, 'ghcr.io/devcontainers/features/node:1': {} }
    const lock = { features: { 'ghcr.io/devcontainers/features/go:1': { version: '1.3.2', resolved: `ghcr.io/devcontainers/features/go@${digest}`, integrity: digest }, 'ghcr.io/devcontainers/features/node:1': { resolved: 'nothing' } } }
    const r = dev({ features }, { '.devcontainer/devcontainer-lock.json': JSON.stringify(lock) })
    expect(r.description.features.map((f) => f.digest)).toEqual([digest, undefined])
    expect(r.files).toEqual([DEV, '.devcontainer/devcontainer-lock.json'])
    expect(readEnvironment({ '.devcontainer.json': JSON.stringify({ features }), '.devcontainer-lock.json': JSON.stringify(lock) }).description.features[0]!.digest).toBe(digest)
    expect(dev({ features }, { '.devcontainer/devcontainer-lock.json': '{' }).problems[0]!.file).toBe('.devcontainer/devcontainer-lock.json')
    // Without features it says nothing
    expect(dev({}, { '.devcontainer/devcontainer-lock.json': '{' })).toMatchObject({ problems: [], files: [DEV] })
  })

  test('what is not understood is listed', () => {
    const r = dev({ hostRequirements: { cpus: 8 }, secrets: { TOKEN: {} }, customizations: { vscode: {} } })
    expect(r.notes.map((n) => [n.field, n.state])).toEqual([['hostRequirements', 'not_understood'], ['secrets', 'not_understood'], ['customizations', 'not_used']])
  })

  test('no JSON, or no object', () => {
    expect(dev('{ "name": ').problems[0]!.message).toStartWith('This is not valid JSON')
    expect(dev('[1]').problems[0]!.message).toBe('This has to be one object: { … }')
  })
})

describe('both files, and several of the open format', () => {
  const file = JSON.stringify({ name: 'From the format', postCreateCommand: 'npm ci', containerEnv: { A: '1', B: '1' } })

  test('ours comes after the open one, and wins where both say something', () => {
    const r = own('name: Ours\nsteps: [npm run build]\nvariables: { B: 2 }\n', { [DEV]: file })
    expect(r.files).toEqual([ENVIRONMENT_FILE, DEV])
    expect(r.description.name).toBe('Ours')
    expect(steps(r)).toEqual(['npm ci', 'npm run build'])
    expect(r.description.variables).toEqual({ A: '1', B: '2' })
  })

  test('from: none leaves the open one out', () => {
    const r = own('from: none\nsteps: [npm run build]\n', { [DEV]: file })
    expect(r.files).toEqual([ENVIRONMENT_FILE])
    expect(steps(r)).toEqual(['npm run build'])
  })

  test('from names one of several', () => {
    const more = { '.devcontainer/api/devcontainer.json': JSON.stringify({ postCreateCommand: 'api' }), '.devcontainer/web/devcontainer.json': JSON.stringify({ postCreateCommand: 'web' }) }
    expect(steps(own('from: .devcontainer/web', more))).toEqual(['web'])
    expect(steps(own('from: .devcontainer/api/devcontainer.json', more))).toEqual(['api'])
    expect(own('from: .devcontainer/none', more).problems.map((p) => p.field)).toEqual(['from'])
    expect(own('from: ../x', more).problems.map((p) => p.field)).toEqual(['from'])
    // Without a name nobody can know which: none is used, and both are noted
    const r = readEnvironment(more)
    expect(r.files).toEqual([])
    expect(r.notes.map((n) => [n.file, n.code])).toEqual([['.devcontainer/api/devcontainer.json', 'needs_name'], ['.devcontainer/web/devcontainer.json', 'needs_name']])
    expect(steps(readEnvironment({ '.devcontainer/web/devcontainer.json': more['.devcontainer/web/devcontainer.json'] }))).toEqual(['web'])
  })

  test('.devcontainer.json at the top counts when the folder has none', () => {
    expect(steps(readEnvironment({ '.devcontainer.json': file }))).toEqual(['npm ci'])
    expect(readEnvironment({ '.devcontainer.json': '{}', [DEV]: file }).files).toEqual([DEV])
  })

  test('our file broken: nothing else is read, so nothing runs by mistake', () => {
    const r = own('steps: [', { [DEV]: file })
    expect(r.problems).toHaveLength(1)
    expect(r.description.steps).toEqual([])
  })

  test('which files are asked for', () => {
    for (const p of [ENVIRONMENT_FILE, '.nexgile/environment.yml', DEV, '.devcontainer.json', '.devcontainer/web/devcontainer.json', '.devcontainer-lock.json', '.devcontainer/devcontainer-lock.json', '.devcontainer/web/devcontainer-lock.json']) expect(isEnvironmentFile(p)).toBe(true)
    for (const p of ['environment.yaml', 'devcontainer-lock.json', 'web/.devcontainer.json', '.devcontainer/a/b/devcontainer.json', '.devcontainer/Dockerfile']) expect(isEnvironmentFile(p)).toBe(false)
  })
})

describe('the description of an organisation', () => {
  test('names repositories, and steps for each of them', () => {
    const r = readOrganisationEnvironment('repositories: [acme/shop-demo, acme/shop-api]\nsteps:\n  - npm ci\n  - { run: go build ./..., repository: shop-api }\n')
    expect(r.problems).toEqual([])
    expect(r.description.repositories).toEqual(['acme/shop-demo', 'acme/shop-api'])
    expect(r.description.steps.map((s) => s.repository)).toEqual([undefined, 'acme/shop-api'])
  })

  test('without a repository, with too many, and with one that is not named', () => {
    expect(readOrganisationEnvironment('steps: [npm ci]').problems.map((p) => p.field)).toEqual(['repositories'])
    expect(readOrganisationEnvironment('repositories: [acme/a]\nfrom: .devcontainer').problems.map((p) => p.field)).toEqual(['from'])
    expect(readOrganisationEnvironment('repositories: [acme/a]\nfrom: none')).toMatchObject({ problems: [], alone: true })
    expect(readOrganisationEnvironment('repositories: [a, b, c, d, e, f]').problems.map((p) => p.field)).toEqual(['repositories'])
    expect(readOrganisationEnvironment('repositories: [acme/a]\nsteps: [{ run: x, repository: acme/b }]').problems.map((p) => p.field)).toEqual(['steps[0].repository'])
  })
})

test('small helpers', () => {
  expect(folderInside('./web//app/')).toBe('web/app')
  expect(folderInside('.')).toBe('')
  for (const bad of ['..', 'a/../../b', '/etc', '~/x', 'C:\\x', 'a\\b', 'a\0b']) expect(folderInside(bad)).toBeNull()
  expect(sameRepository('Acme/Shop', 'shop')).toBe(true)
  expect(sameRepository('Acme/Shop', 'acme/shop')).toBe(true)
  expect(sameRepository('acme/shop', 'other/shop')).toBe(false)
  expect(fillVariables('${unknown:x} ${containerEnv:A:b}', '/w/x')).toBe('${unknown:x} b')
})
