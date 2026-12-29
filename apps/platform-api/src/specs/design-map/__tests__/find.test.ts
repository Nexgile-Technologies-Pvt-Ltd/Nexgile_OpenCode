import { describe, expect, test } from 'bun:test'
import { FILE_BYTES, filesToRead, findParts, scheduleWords, titleOf, type FoundPart } from '../from-code/find.ts'
import type { RepositoryFiles } from '../from-code/manifests.ts'
import { MADE_UP, repositoryOf } from './repositories.ts'

/** As the route reads it: only the files that are asked for have a text. */
const asRead = (files: RepositoryFiles): RepositoryFiles => ({ paths: files.paths, texts: new Map(filesToRead(files.paths).flatMap((p) => (files.texts.has(p) ? [[p, files.texts.get(p)!] as const] : []))) })
const find = (files: Record<string, string>): FoundPart[] => findParts([{ name: 'acme/shop', files: asRead(repositoryOf(files)) }])
const said = (parts: readonly FoundPart[]) => parts.map((p) => `${p.kind} ${p.name}`)

describe('the parts of three made-up systems', () => {
  for (const [title, make] of MADE_UP) {
    test(`${title}: every part that a person listed, and no other`, () => {
      const { repositories, parts } = make()
      const found = findParts(repositories.map((r) => ({ name: r.name, files: asRead(r.files) })))
      expect(said(found).sort()).toEqual(parts.map(([name, kind]) => `${kind} ${name}`).sort())
    })
    test(`${title}: every arrow that a person listed, and no other`, () => {
      const { repositories, arrows } = make()
      const found = findParts(repositories.map((r) => ({ name: r.name, files: asRead(r.files) })))
      const names = new Map(found.map((p) => [p.key, p.name]))
      expect(found.flatMap((p) => p.uses.map((u) => `${p.name} > ${names.get(u)}`)).sort()).toEqual(arrows.map(([from, to]) => `${from} > ${to}`).sort())
    })
  }

  test('the same files give the same parts, in whatever order they come', () => {
    const { repositories } = MADE_UP[0]![1]()
    const [{ name, files }] = repositories as [(typeof repositories)[number]]
    const turned: RepositoryFiles = { paths: new Set([...files.paths].reverse()), texts: new Map([...files.texts].reverse()) }
    expect(findParts([{ name, files: turned }])).toEqual(findParts([{ name, files }]))
  })

  test('a part has its folders with their repositories, its line and the files that show it', () => {
    const found = findParts(MADE_UP[2]![1]().repositories)
    expect(found.find((p) => p.name === 'Dispatcher')).toMatchObject({
      code: [{ repository: 'acme/visits', path: 'cmd/dispatcher' }],
      seenIn: ['acme/visits//compose.yaml', 'acme/visits//go.mod', 'acme/visits-deploy//overlays/prod/dispatcher.yaml'],
    })
    expect(found.find((p) => p.name === 'Planner')!.line).toBe('Which engineer goes where, and in which order.')
    expect(findParts(MADE_UP[1]![1]().repositories).find((p) => p.name === 'Payout batch')!.line).toBe('Runs every day at 02:30')
  })
})

describe('one build file after the other', () => {
  const cases: Array<[string, Record<string, string>, string[]]> = [
    ['Django with Celery in a Procfile', { 'requirements.txt': 'Django==5.1\ncelery==5.4\npsycopg2-binary==2.9\n', 'manage.py': '', Procfile: 'release: python manage.py migrate\nweb: gunicorn shop.wsgi\nworker: celery -A shop worker\n' }, ['service Shop', 'job Worker', 'store PostgreSQL']],
    ['Rails', { Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 8'\ngem 'pg'\ngem \"sidekiq\"\n", 'config/application.rb': '', 'config.ru': '' }, ['service Shop', 'store PostgreSQL', 'store Redis']],
    ['Laravel', { 'composer.json': '{"name":"acme/shop","description":"Sells.","require":{"php":"^8.3","laravel/framework":"^12"}}', artisan: '', 'public/index.php': '' }, ['service Shop']],
    [
      '.NET',
      {
        'src/Shop.Api/Shop.Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><PackageReference Include="Npgsql" Version="9" /><ProjectReference Include="..\\Shop.Domain\\Shop.Domain.csproj" /></ItemGroup></Project>',
        'src/Shop.Invoicing/Shop.Invoicing.csproj': '<Project Sdk="Microsoft.NET.Sdk.Worker"><ItemGroup><ProjectReference Include="..\\Shop.Domain\\Shop.Domain.csproj" /></ItemGroup></Project>',
        'src/Shop.Domain/Shop.Domain.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>',
        'src/Shop.Desk/Shop.Desk.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>WinExe</OutputType><UseWPF>true</UseWPF></PropertyGroup></Project>',
      },
      ['application Desk', 'service Shop API', 'job Invoicing', 'store PostgreSQL', 'piece Domain'],
    ],
    ['Rust', { 'Cargo.toml': '[workspace]\nmembers = ["gateway"]\n', 'gateway/Cargo.toml': '[package]\nname = "gateway"\ndescription = "Lets others in."\n[dependencies]\naxum = "0.8"\n', 'gateway/src/main.rs': '' }, ['service Gateway']],
    [
      'Delphi: the programs of one folder, each by itself, with the database that their data unit opens',
      {
        'Graves.dpr': "program Graves;\n// uses Nothing;\nuses\n  Forms,\n  uDb in 'src\\uDb.pas', // the database\n  uLease in 'src\\uLease.pas';\n{$R *.res}\nbegin\n  Application.Run;\nend.\n",
        'GravesNight.dpr': "program GravesNight;\r\n{$APPTYPE CONSOLE}\r\nuses SysUtils, uDb in 'src\\uDb.pas';\r\nbegin\r\nend.\r\n",
        'server/GravesServer.dpr': 'program GravesServer;\nuses Vcl.SvcMgr, uMain;\nbegin\nend.\n',
        'tools/GravesPrint.dpr': 'library GravesPrint;\nuses Classes;\nbegin\nend.\n',
        'src/uDb.pas': 'unit uDb;\ninterface\nuses Classes, IBDatabase, IBQuery;\nimplementation\nend.\n',
        'src/uLease.pas': 'unit uLease;\ninterface\nuses FireDAC.Phys.PG;\nimplementation\nend.\n',
      },
      ['application Graves', 'service Graves server', 'job Graves night', 'store Firebird'],
    ],
    ['Lazarus', { 'shop.lpr': "program shop;\nuses Interfaces, Forms, dmMain;\nbegin end.", 'dmMain.pas': 'unit dmMain;\ninterface\nuses sqldb, PQConnection;\nimplementation\nend.' }, ['application Shop', 'store PostgreSQL']],
    ['a data unit without a project of Delphi', { 'src/uDb.pas': 'unit uDb;\ninterface\nuses IBDatabase;\nimplementation\nend.' }, []],
    ['Visual Basic 6', { 'Till.vbp': 'Type=Exe\r\nForm=frmTill.frm\r\nName="Till"\r\nVersionFileDescription="Sells at the desk."\r\n', 'lib/Money.vbp': 'Type=OleDll\r\nName="Money"\r\n', 'x/Broken.vbp': '' }, ['application Till']],
    ['a Go program of one command', { 'go.mod': 'module example.test/acme/quotes\n', 'main.go': '' }, ['service Quotes']],
    ['an Electron application', { 'package.json': '{"name":"desk","main":"dist/main.js","scripts":{"start":"electron ."},"devDependencies":{"electron":"39"}}' }, ['application Desk']],
    ['a server without a framework', { 'package.json': '{"name":"hooks","scripts":{"start":"node server.js"}}', 'server.js': '' }, ['service Hooks']],
    ['an image alone', { 'pricing/Dockerfile': 'FROM scratch', 'docker/Dockerfile': '' }, ['service Pricing']],
    ['a library alone', { 'package.json': '{"name":"@acme/money","main":"index.js","exports":"./index.js","scripts":{"test":"bun test"}}' }, []],
    ['a page and its server in one folder', { 'package.json': '{"name":"shop","scripts":{"start":"next start"},"dependencies":{"next":"16","react":"19","express":"5"}}' }, ['application Shop']],
  ]
  for (const [title, files, expected] of cases) test(title, () => expect(said(find(files))).toEqual(expected))
})

test('Delphi: a program uses the database of its own unit only, and its box leads to the project file', () => {
  const found = find({
    'Graves.dpr': "program Graves;\nuses uDb in 'src\\uDb.pas';\nbegin end.",
    'Viewer.dpr': 'program Viewer;\nuses Forms;\nbegin end.',
    'src/uDb.pas': 'unit uDb;\ninterface\nuses IBDatabase;\nimplementation\nend.',
  })
  expect(found.map((p) => [p.name, p.uses, p.seenIn])).toEqual([['Graves', ['firebird'], ['acme/shop//Graves.dpr']], ['Viewer', [], ['acme/shop//Viewer.dpr']], ['Firebird', [], ['acme/shop//Graves.dpr']]])
  expect(filesToRead(['Graves.dpr', 'src/uDb.pas', 'src/uLease.pas', 'src/uDebt.pas'])).toEqual(['Graves.dpr', 'src/uDb.pas'])
  expect(filesToRead(['src/uDb.pas'])).toEqual([])
})

describe('what must not disturb it', () => {
  test('no files, files without a build file, broken ones: nothing or the rest, never an error', () => {
    expect(findParts([])).toEqual([])
    expect(find({})).toEqual([])
    expect(find({ 'README.md': '# Shop', 'src/a.c': '' })).toEqual([])
    const broken = { 'package.json': '{"name": ', 'compose.yaml': 'services: [\n', 'pyproject.toml': '= =', 'pom.xml': '<project', 'go.mod': '', 'Cargo.toml': '[', 'pubspec.yaml': ': :', 'composer.json': '[]' }
    expect(() => find(broken)).not.toThrow()
    expect(said(find({ ...broken, 'api/package.json': '{"name":"api","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}' }))).toContain('service API')
  })
  test('build files whose values have the wrong shape', () => {
    for (const text of ['null', '3', '"x"', '[]', '{"dependencies":[1],"scripts":3,"name":{}}']) expect(() => find({ 'package.json': text, 'composer.json': text })).not.toThrow()
    for (const text of ['services: 3', 'services: { a: null }', 'services: { a: { build: 3, depends_on: 4, environment: 5, command: { a: 1 } } }', '- a', '']) expect(() => find({ 'compose.yaml': text })).not.toThrow()
    expect(() => find({ 'k8s/a.yaml': 'kind: Deployment\nmetadata: 3\nspec: x\n---\nkind: CronJob\nmetadata: { name: x }\nspec: { jobTemplate: 3 }\n' })).not.toThrow()
  })
  test('a compose file that multiplies itself by aliases is left out, and the rest is read', () => {
    const bomb = `a: &a [x,x,x,x,x,x,x,x,x]\n${'bcdefgh'.split('').map((c, i) => `${c}: &${c} [${Array(9).fill(`*${'abcdefgh'[i]}`).join(',')}]`).join('\n')}\nservices: { x: { image: postgres, environment: *h } }\n`
    const start = performance.now()
    expect(said(find({ 'compose.yaml': bomb, 'api/package.json': '{"name":"api","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}' }))).toEqual(['service API'])
    expect(performance.now() - start).toBeLessThan(1000)
  })
  test('of several workloads in one file, one that does not read leaves the others', () => {
    const one = (name: string) => `kind: Deployment\nmetadata: { name: ${name} }\nspec: { template: { spec: { containers: [{ name: a, image: ${name} }] } } }\n`
    expect(said(find({ 'k8s/all.yaml': `---\n${one('orders')}---\nkind: Deployment\n  metadata: [\n--- # the last\n${one('stock')}` }))).toEqual(['service Orders', 'service Stock'])
  })
  test('what a service says itself wins over what it shares', () => {
    const [api] = find({ 'compose.yaml': 'x-all: &all { image: redis, environment: { A: "http://web:80" } }\nservices:\n  web: { build: web }\n  api: { <<: *all, image: acme/api }\n' })
    expect([api!.name, api!.kind, api!.uses]).toEqual(['API', 'service', ['web']])
  })
  test('two parts that wait for each other keep both arrows, and none points at itself', () => {
    const found = find({ 'compose.yaml': 'services:\n  a-api: { build: a, environment: { B: "http://b-api:80", ME: "http://a-api:80" } }\n  b-api: { build: b, environment: { A: "http://a-api:80" } }\n' })
    expect(found.map((p) => [p.name, p.uses])).toEqual([['A API', ['bapi']], ['B API', ['aapi']]])
  })
  test('two databases of one make: the libraries do not say which, so there is no arrow', () => {
    const found = find({ 'compose.yaml': 'services:\n  orders-db: { image: postgres }\n  stock-db: { image: postgres }\n', 'api/package.json': '{"name":"api","scripts":{"start":"node a.js"},"dependencies":{"express":"5","pg":"8"}}' })
    expect(said(found)).toEqual(['service API', 'store Orders DB', 'store Stock DB'])
    expect(found[0]!.uses).toEqual([])
  })
  test('the files that are read: near the root first, never a test, an example or what is installed', () => {
    expect(filesToRead(['a/b/package.json', 'package.json', 'node_modules/x/package.json', 'examples/x/package.json', 'src/__tests__/package.json', 'docs/compose.yaml', 'compose.yaml', 'docker-compose.test.yml', 'src/x.ts', 'k8s/api.yaml', 'k8s/values.yaml', '.env.example', '.env', 'api/.env.sample'])).toEqual(['.env.example', 'compose.yaml', 'package.json', 'api/.env.sample', 'k8s/api.yaml', 'a/b/package.json'])
    expect(filesToRead(Array.from({ length: 900 }, (_, i) => `p${i}/package.json`))).toHaveLength(300)
  })
  test('what the build file does not say, the first sentence of the text beside it may', () => {
    const service = (readme: string, description = '') => find({ 'orders/package.json': `{"name":"orders"${description},"scripts":{"start":"node a.js"},"dependencies":{"express":"5","pg":"8"}}`, 'orders/README.md': readme })
    const line = (readme: string, description?: string) => service(readme, description).find((p) => p.name === 'Orders')!.line
    expect(line('# Orders\n\n[![Build](https://ci.acme.test/b.svg)](https://ci.acme.test)\n\nMakes an **order** of a [basket](../basket), once.\nIt never makes two.')).toBe('Makes an order of a basket, once')
    expect(line('---\ntitle: x\n---\nOrders\n======\n\n<!-- nothing yet -->\n```sh\nbun install the orders\n```\nSends the order to the warehouse')).toBe('Sends the order to the warehouse')
    expect(line('# Orders\r\n\r\nTakes the orders of the shop.\r\n')).toBe('Takes the orders of the shop')
    // the build file goes first
    expect(line('Makes an order of a basket.', ',"description":"Orders of the shop"')).toBe('Orders of the shop')
    for (const nothing of ['', '# Orders', '# Orders\n\n- one\n- two of them now', '## Setup\n\nRun this command:', 'This project was bootstrapped with Create React App.', 'Orders service.', '| a | b |\n| - | - |', '```\nnever closed, but long enough to be words'.repeat(3), `${'<!-- '.repeat(1000)}`]) {
      expect([nothing.slice(0, 30), line(nothing)]).toEqual([nothing.slice(0, 30), null])
    }
    expect(line(`${'Every word of it counts '.repeat(40)}.`)!.length).toBeLessThanOrEqual(160)
    // a name that somebody may not know says what it is
    expect(service('').find((p) => p.name === 'PostgreSQL')!.line).toBe('Database')
  })
  test('the texts that are read stand beside a build file, and are few', () => {
    expect(filesToRead(['README.md', 'docs/README.md', 'a/README.md', 'a/package.json', 'b/readme.txt', 'b/Dockerfile', 'c/README.md'])).toEqual(['a/package.json', 'a/README.md', 'b/readme.txt'])
    expect(filesToRead(Array.from({ length: 90 }, (_, i) => [`p${i}/package.json`, `p${i}/README.md`]).flat())).toHaveLength(130)
  })
  test('a build file written to keep the reader busy does not', () => {
    const full = (piece: string) => piece.repeat(Math.ceil(FILE_BYTES / piece.length)).slice(0, FILE_BYTES)
    const pieces = ['<dependency>', '<parent>', '<artifactId> ', '</dependency>', '<PackageReference ', '<ProjectReference Include="', '<Project ', '\n', ' ', 'a.a/', 'gem ', 'implementation("', '[', '{', '- ', 'a: ', 'a:\n', '&a ', '"', '${', 'http://a', '(', '# ', 'x = 1\n', '[a]\n', 'A=']
    for (const path of ['pom.xml', 'a/build.gradle', 'b.csproj', 'go.mod', 'Gemfile', 'requirements.txt', 'Pipfile', 'pyproject.toml', 'package.json', 'pubspec.yaml', 'compose.yaml', 'k8s/a.yaml', 'Procfile', '.env.example', 'Cargo.toml']) {
      for (const piece of pieces) {
        const text = full(piece)
        const start = performance.now()
        find({ [path]: text })
        const took = performance.now() - start
        if (took > 1500) throw new Error(`${path} full of ${JSON.stringify(piece)} took ${Math.round(took)} ms`)
      }
    }
  }, 60_000)
  test('300 packages that use each other are joined in time', () => {
    const files = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}/package.json`, JSON.stringify({ name: `p${i}`, scripts: { start: 'node a.js' }, dependencies: { express: '5', ...Object.fromEntries(Array.from({ length: 20 }, (_, k) => [`p${(i + k + 1) % 300}`, '1'])) } })]))
    const start = performance.now()
    expect(find(files)).toHaveLength(300)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

describe('names and times in words', () => {
  test('a folder is called as people say it', () => {
    expect(['checkout-service', 'web-api', 'orders-db', 'claimsApi', 'UI', 'x', '@@'].map(titleOf)).toEqual(['Checkout service', 'Web API', 'Orders DB', 'Claims API', 'UI', 'X', '@@'])
    expect(titleOf('a'.repeat(200))).toHaveLength(80)
  })
  test('a schedule', () => {
    expect(['30 2 * * *', '0 6 * * 1', '*/5 * * * *', '7 * * * *', '0 0 1 * *', ''].map(scheduleWords)).toEqual(['Runs every day at 02:30', 'Runs at 06:00 on the days 1', 'Runs every 5 minutes', 'Runs every hour', 'Runs on the schedule 0 0 1 * *', 'Runs on the schedule '])
  })
})
