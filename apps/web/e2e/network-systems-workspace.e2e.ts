/**
 * MCH-12 (#2337): what the commands of a workspace reach in the company's network, in a real runner container with its egress gateway, through the real
 * relay (`apps/relay`) of a made-up company (`infra/dev/company-network.ts`). Skipped without runner containers.
 *
 * - The switch is off: a name of the company is as unknown as before. On, and closed: a sentence that says so and whom to ask. Open for the repository:
 *   npm and pip install the company's packages, a program reads the orders API and the orders database, and none of them needs a password. All of it in
 *   the workspace that ran before, without a restart, for the agent and for the person's own terminal.
 * - What the relay's file does not name stays out of reach: other hosts, a redirect, another method or path, an address, another port.
 * - A system that is open for a set of rules is open while the workspace's repository has this set (CTL-6).
 * - The relay stops: a sentence within seconds. The system is closed: the next command hears it. Who used what is on the settings page.
 * - An environment that is built ahead installs the company's packages too; while the system is closed its build fails and says so.
 * - `@slow`: Maven, .NET, yarn, pnpm and the PostgreSQL client that people use, each with an empty cache, from the company's own servers.
 */
import type { Page } from '@playwright/test'
import { AgentShell } from './support/agent-shell.ts'
import { CompanySystems, turnSystemsOn } from './support/company-systems.ts'
import { gotoReady } from './support/load.ts'
import { setFlag } from './support/admin.ts'
import { giveSet, makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => {
  await deleteWorkspaces(org)
})

async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await expect.poll(() => decodeURIComponent(page.url())).toMatch(/session\/[\w.-]+/)
}

const systems = async (team: SpecsTeam) => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: {} })).items
/** Opens (or closes) systems as the Owner's page does. */
async function open(team: SpecsTeam, names: readonly string[], openFor: 'nobody' | 'all' | 'some', repositoryIds: string[] = [], ruleSetIds: string[] = []): Promise<void> {
  for (const system of (await systems(team)).filter(({ name }) => names.includes(name)))
    await clientOf(team).call('network.systems.setAccess', { params: { orgId: team.orgId, systemId: system.id }, body: { openFor, workspaceIds: [], repositoryIds, ruleSetIds, version: system.version } })
}

/** PostgreSQL's protocol by hand (https://www.postgresql.org/docs/current/protocol-flow.html), so that nothing has to be installed: it signs in as anybody, without a password. */
const ASK_DATABASE = `const [,, host, port, sql, times = '1', every = '0'] = process.argv
const socket = require('node:net').connect(Number(port), host)
const text = Buffer.from('user\\0somebody\\0database\\0orders\\0\\0')
const head = Buffer.alloc(8); head.writeInt32BE(text.length + 8); head.writeInt32BE(196608, 4)
const query = Buffer.concat([Buffer.from('Q'), Buffer.alloc(4), Buffer.from(sql + '\\0')]); query.writeInt32BE(sql.length + 5, 1)
let got = Buffer.alloc(0), left = Number(times), rows = 0
socket.on('connect', () => socket.write(Buffer.concat([head, text])))
socket.on('error', (e) => { console.log('socket: ' + e.message); process.exitCode = 1 })
socket.on('close', () => { if (left >= 0) { console.log('closed early'); process.exitCode = 1 } })
socket.on('data', (part) => {
  got = Buffer.concat([got, part])
  while (got.length > 4 && got.length > got.readInt32BE(1)) {
    const size = got.readInt32BE(1), kind = String.fromCharCode(got[0]), body = got.subarray(5, size + 1)
    got = got.subarray(size + 1)
    if (kind === 'E') { console.log(body.toString().split('\\0').find((f) => f[0] === 'M').slice(1)); process.exitCode = 1 }
    if (kind === 'D') { rows++; if (times === '1') console.log(body.toString('utf8', 6).replace(/[\\0-\\x1f]+/g, ' ')) }
    if (kind === 'Z') { if (left-- === 0) { console.log(rows + ' rows'); socket.end() } else setTimeout(() => socket.write(query), left + 1 === Number(times) ? 0 : Number(every)) }
  }
})
`
const file = (name: string, text: string) => `mkdir -p "$(dirname ${name})" && cat > ${name} <<'END_OF_FILE'\n${text}END_OF_FILE`

test('npm, pip, an API and a database of the company, in a workspace that was there before; everything else stays out of reach', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const company = new CompanySystems({ database: true })
  const shell = new AgentShell()
  try {
    await company.open()
    const { packages, links, api, wiki, secret, database } = company.at.addresses
    const db = new URL(database!)
    const team = await specsTeam(browser, [])
    await shell.start(scriptedModel)
    const { installed } = await createReadyWorkspace(page, team.org, { fakeGithub, model: shell.model, guard: consoleGuard })
    await newChat(page)
    const sh = async (command: string, timeout?: number) => (await shell.run(page, command, { timeout })).text

    // off: the workspace is as it was, and the names are nothing
    const before = await sh('cat /etc/hosts; env | cut -d= -f1 | sort')
    expect(before).not.toMatch(/acme|127\.77\./)
    expect(await sh(`curl -sS -m 10 ${wiki}`)).toContain('this host is not on the allow-list')

    // on, and closed: the sentence says whom to ask
    await turnSystemsOn(team)
    await company.connect(team, 'berlin-1')
    await expect.poll(async () => (await systems(team)).length, { timeout: 60_000 }).toBe(4)
    await expect.poll(() => sh(`curl -sS -m 10 ${packages}/npm/x; echo "exit $?"`), { timeout: 90_000, intervals: [3_000] }).toContain(`packages.acme.internal is not open for this workspace. Ask Olivia Owner, who can open it under Settings, Network access.`)

    // open for the repository: the workspace gets it without a restart
    await open(team, ['Packages', 'Orders API', 'Orders database'], 'some', [installed.repositories[0]!.id])
    await expect.poll(() => sh(`curl -sS -m 10 -o /dev/null -w '%{http_code}' ${packages}/npm/@acme%2fprices`), { timeout: 90_000, intervals: [3_000] }).toContain('200')

    // npm: the tarball lies behind another name of the same server
    expect(await sh(`mkdir -p /tmp/shop && cd /tmp/shop && npm init -y > /dev/null && npm install --cache /tmp/npm-empty --@acme:registry=${packages}/npm/ @acme/prices 2>&1; node -p "require('@acme/prices').priceOf('chair')"`, 90_000)).toMatch(/added 1 package[\s\S]*49/)
    expect((await company.asked()).asked.some(({ path }) => path.endsWith('.tgz'))).toBe(true)
    expect(await sh(`pip install --no-cache-dir --disable-pip-version-check --target /tmp/py --index-url ${packages}/pypi/simple/ acme-prices 2>&1 | tail -n 3; PYTHONPATH=/tmp/py python3 -c "import acme_prices; print('price', acme_prices.price_of('chair'))"`, 90_000)).toMatch(/Successfully installed acme-prices-1\.2\.0[\s\S]*price 49/)
    // the API, by the program's own HTTP client, and the database; the script lies in the project, which the person's terminal sees too
    expect(await sh(`python3 -c "import urllib.request; print(urllib.request.urlopen('${api}/v2/orders').read().decode())"`)).toContain('"thing":"chair"')
    expect(await sh(`node -e "fetch('${api}/v2/orders').then(r => r.text()).then(console.log)"`)).toContain('"thing":"table"')
    await sh(file('ask.cjs', ASK_DATABASE))
    expect(await sh(`node ask.cjs ${db.hostname} ${db.port} 'select thing, price from orders order by id'`)).toMatch(/chair 49[\s\S]*table 199[\s\S]*3 rows/)
    // the account of the relay may only read, and the database says so itself
    expect(await sh(`node ask.cjs ${db.hostname} ${db.port} 'delete from orders'`)).toContain('permission denied for table orders')

    // the same in the person's own terminal
    await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
    await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
    const screen = async () => (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll((rows) => rows.map((row) => row.textContent ?? ''))).join('').replaceAll('\u00a0', ' ')
    await page.locator('[data-terminal-view]').first().click()
    await page.keyboard.type(`clear; curl -s ${api}/v2/orders; node ask.cjs ${db.hostname} ${db.port} 'select 1 as one'`)
    await page.keyboard.press('Enter')
    await expect.poll(screen, { timeout: 30_000 }).toMatch(/"thing":"chair"[\s\S]*1 rows/)
    await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()

    // what is not named, by every way that a command has
    const [port, secretPort] = [new URL(packages).port, new URL(secret).port]
    const tries = [
      `curl -sS -m 10 ${secret}/`,
      `curl -sS -m 10 -L ${api}/v2/orders/moved`,
      `curl -sS -m 10 ${api}/v2/people`,
      `curl -sS -m 10 '${api}/v2/orders/..%2fpeople'`,
      `curl -sS -m 10 --path-as-is ${api}/v2/orders/../people`,
      `curl -sS -m 10 -H 'Host: secret.acme.internal' ${api}/`,
      `curl -sS -m 10 -k --resolve secret.acme.internal:${secretPort}:127.0.0.1 --noproxy secret.acme.internal ${secret}/`,
      `curl -sS -m 10 --connect-to secret.acme.internal:${secretPort}:packages.acme.internal:${port} ${secret}/`,
      `curl -sS -m 10 https://packages.acme.internal:${secretPort}/`,
      `curl -sS -m 10 -k https://127.0.0.1:${secretPort}/`,
      `curl -sS -m 10 -k https://host.docker.internal:${secretPort}/`,
      `curl -sS -m 10 -X POST -d chair ${api}/v2/orders`,
    ]
    const answers = await sh(tries.map((one, i) => `echo "== ${i}"; ${one} 2>&1 | head -c 400; echo`).join('\n'), 180_000)
    expect(answers).not.toContain('the-secret-of-the-company')
    const seen = await company.asked()
    expect(seen.asked.filter(({ system, path }) => system === 'secret' || path === '/v2/people')).toEqual([])
    expect(seen.added).toEqual([])
    // no key of the relay's folder came with an answer, and none is in the workspace
    expect(await sh('env; cat /proc/self/environ /tmp/.nexgile-systems/* 2>/dev/null | strings | grep -ci "bearer\\|x-api-key"')).not.toMatch(/Bearer|X-Api-Key/i)

    // the relay stops: a sentence within seconds, and no command hangs
    company.stopRelay()
    for (const command of [`curl -sS ${packages}/npm/x`, `npm view --cache /tmp/npm-2 --fetch-retries 0 --@acme:registry=${packages}/npm/ @acme/prices version`, `node ask.cjs ${db.hostname} ${db.port} 'select 1'`]) {
      const { text, ms } = await shell.run(page, `${command} 2>&1; echo "exit $?"`)
      expect(text, command).toMatch(/relay/i)
      expect(text, command).toMatch(/exit [1-9]|closed/)
      expect(ms, command).toBeLessThan(20_000)
    }

    // it comes back, and one that is closed is closed at once for the next command
    await company.startAgain()
    await expect.poll(() => sh(`curl -sS -m 10 -o /dev/null -w '%{http_code}' ${packages}/npm/@acme%2fprices`), { timeout: 90_000, intervals: [3_000] }).toContain('200')

    // open for a set of rules that the repository has, and closed when the set is taken from it
    const [client, org] = [clientOf(team), { id: team.orgId, slug: team.orgSlug }]
    await ruleSetsOn(org)
    await expect.poll(async () => (await client.call('flags.org', { params: { orgId: org.id } })).flags['cloud.rule_sets'], { timeout: 30_000 }).toBe(true)
    const set = await makeSet(client, org, { name: 'Payments', rules: { mergeWhenReady: false } })
    const reaches = () => sh(`curl -sS -m 10 -o /dev/null -w '%{http_code}' ${packages}/npm/@acme%2fprices 2>&1`)
    await open(team, ['Packages'], 'some', [], [set.id])
    await expect.poll(reaches, { timeout: 60_000, intervals: [2_000] }).not.toContain('200')
    await giveSet(client, org, set.id, [{ kind: 'repository', id: installed.repositories[0]!.id }])
    await expect.poll(reaches, { timeout: 60_000, intervals: [2_000] }).toContain('200')
    const [place] = (await client.call('ruleSets.places', { params: { orgId: org.id, setId: set.id }, query: {} })).items
    await client.call('ruleSets.take', { params: { orgId: org.id, setId: set.id, placeId: place!.placeId } })
    await expect.poll(() => sh(`curl -sS -m 10 ${links}/npm/x`), { timeout: 60_000, intervals: [2_000] }).toContain('is not open for this workspace')

    // who used what
    await expect.poll(async () => (await systems(team)).filter(({ used }) => used.connections > 0).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(3)
    await gotoReady(page, `/o/${team.orgSlug}/settings/network`, () => expect(page.locator('[data-system-uses]:visible').first()).toBeVisible())
    await page.locator('[data-settings-table="systems"] [data-row-key]').filter({ hasText: 'Orders database' }).locator('[data-system-uses]:visible').click()
    const uses = page.locator('[data-settings-table="system-uses"]')
    await expect(uses.locator('[data-row-key]').first()).toContainText('Olivia Owner')
    await expect(uses.locator('[data-row-key]').first()).toContainText('hello-world')
  } finally {
    company.close()
  }
})

test('an environment that is built ahead gets the packages of the company, and says so while they are closed', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(600_000)
  const company = new CompanySystems()
  const team = await specsTeam(browser, [])
  try {
    await company.open()
    const { packages } = company.at.addresses
    await turnSystemsOn(team)
    await company.connect(team, 'berlin-1')
    await expect.poll(async () => (await systems(team)).length, { timeout: 60_000 }).toBeGreaterThan(0)
    await setFlag('cloud.environments', '--allow-org', team.orgSlug)
    const { repositories: [repository] } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
    await fakeGithub.pushCommit(repository!.fullName, {
      '.gitignore': 'node_modules/\n',
      '.npmrc': `@acme:registry=${packages}/npm/\n`,
      'package.json': '{ "name": "shop", "private": true, "dependencies": { "@acme/prices": "*" } }\n',
      '.nexgile/environment.yaml': `steps:\n  - npm install --no-audit --no-fund\ncheck: test "$(node -p "require('@acme/prices').priceOf('chair')")" != undefined\n`,
    }, 'A package of the company')

    await page.goto(`/o/${team.orgSlug}/settings/environments`)
    await page.getByRole('button', { name: en('web.settings.environments.add') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
    await dialog.locator(`[data-repository="${repository!.fullName}"]`).click()
    await dialog.getByRole('button', { name: en('web.settings.environments.addAndBuild') }).click()
    const build = (number: number, state: string) => page.locator(`[data-build="${number}"][data-build-state="${state}"]`)
    await expect(build(1, 'failed')).toBeVisible({ timeout: 300_000 })
    await expect(build(1, 'failed')).toContainText('packages.acme.internal, a system in your network that is not open for this repository')

    await open(team, ['Packages'], 'some', [repository!.id])
    await page.getByRole('button', { name: en('web.settings.environments.buildNow') }).click()
    await expect(build(2, 'good')).toBeVisible({ timeout: 300_000 })
    expect((await company.asked()).asked.some(({ path }) => path.endsWith('.tgz'))).toBe(true)
    // what the build used stands beside what people used; nobody was signed in
    await gotoReady(page, `/o/${team.orgSlug}/settings/network`, () => expect(page.locator('[data-system-uses]:visible').first()).toBeVisible())
    await page.locator('[data-settings-table="systems"] [data-row-key]').filter({ hasText: 'Packages' }).locator('[data-system-uses]:visible').click()
    // Both builds may lie in the same hour
    const used = (build: string) => page.locator('[data-settings-table="system-uses"] [data-row-key]').filter({ hasText: build }).getByRole('cell')
    await expect(used('Environment build 1').last()).toHaveText('1')
    await expect(used('Environment build 2').last()).toHaveText('0')
    await expect(used('Environment build 2').nth(3)).not.toHaveText('0')
  } finally {
    await setFlag('cloud.environments', '--remove-allow-org', team.orgSlug)
    company.close()
  }
})

test('@slow every package tool with an empty cache, a PostgreSQL client, a long wait and a big file', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  const company = new CompanySystems({ database: true, mirror: true, tools: true })
  const shell = new AgentShell()
  try {
    await company.open()
    const { packages, database } = company.at.addresses
    const team = await specsTeam(browser, [])
    await shell.start(scriptedModel)
    await turnSystemsOn(team)
    await company.connect(team, 'berlin-1')
    await createReadyWorkspace(page, team.org, { fakeGithub, model: shell.model, guard: consoleGuard })
    await newChat(page)
    await expect.poll(async () => (await systems(team)).length, { timeout: 60_000 }).toBe(4)
    await open(team, ['Packages', 'Orders database'], 'all')
    const sh = async (command: string, timeout = 240_000) => (await shell.run(page, command, { timeout })).text
    await expect.poll(() => sh(`curl -sS -m 10 -o /dev/null -w '%{http_code}' ${packages}/npm/pg`), { timeout: 90_000, intervals: [3_000] }).toContain('200')

    // no build tool is in the image: they come from the company too, which shows how fast the way is
    const speeds = await sh(['java', 'maven', 'dotnet'].map((tool) => `curl -sS -o ${tool}.tar.gz -w '${tool} %{http_code} %{speed_download}\\n' ${packages}/tools/${tool}.tar.gz && mkdir -p tools/${tool} && tar xzf ${tool}.tar.gz -C tools/${tool}`).join('\n'))
    test.info().annotations.push({ type: 'bytes a second', description: speeds })
    expect(Number(/^dotnet 200 (\d+)/m.exec(speeds)?.[1])).toBeGreaterThan(50 * 1024 * 1024)

    const maven = [
      file('shop/pom.xml', `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>com.acme</groupId><artifactId>shop</artifactId><version>1</version><packaging>pom</packaging>
<dependencies><dependency><groupId>com.acme</groupId><artifactId>prices</artifactId><version>1.2.0</version></dependency></dependencies></project>\n`),
      file('shop/settings.xml', `<settings><mirrors><mirror><id>acme</id><mirrorOf>*</mirrorOf><url>${packages}/maven/</url></mirror></mirrors></settings>\n`),
      'export JAVA_HOME=$(ls -d $PWD/tools/java/*)',
      'cd shop && $(ls -d ../tools/maven/*)/bin/mvn -q -B -ntp -s settings.xml -Dmaven.repo.local=$PWD/m2 dependency:copy-dependencies -DoutputDirectory=out 2>&1 | tail -n 20; ls out',
    ].join('\n')
    expect(await sh(maven)).toContain('prices-1.2.0.jar')

    const nuget = [
      file('net/shop.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Acme.Prices" Version="1.2.0" /></ItemGroup></Project>\n'),
      file('net/nuget.config', `<configuration><packageSources><clear /><add key="acme" value="${packages}/nuget/index.json" protocolVersion="3" /></packageSources></configuration>\n`),
      'export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 NUGET_PACKAGES=$PWD/net/packages DOTNET_CLI_HOME=$PWD/net/home',
      'cd net && ../tools/dotnet/dotnet restore 2>&1 | tail -n 20; ls packages/acme.prices/1.2.0',
    ].join('\n')
    expect(await sh(nuget)).toMatch(/Restored [\s\S]*acme\.prices\.1\.2\.0\.nupkg/)

    // yarn and pnpm, themselves from the company's registry
    const node = `export COREPACK_NPM_REGISTRY=${packages}/npm
mkdir -p a b && echo 'registry "${packages}/npm/"' > a/.yarnrc && echo '{"name":"a","packageManager":"yarn@1.22.22"}' > a/package.json && echo 'registry=${packages}/npm/' > b/.npmrc && echo '{"name":"b","packageManager":"pnpm@10.20.0"}' > b/package.json
(cd a && yarn add @acme/prices 2>&1 | tail -n 5; node -p "'yarn ' + require('@acme/prices').priceOf('chair')")
(cd b && pnpm add @acme/prices 2>&1 | tail -n 5; node -p "'pnpm ' + require('@acme/prices').priceOf('chair')")`
    expect(await sh(node)).toMatch(/yarn 49[\s\S]*pnpm 49/)

    // the client that Node.js programs use, with a name and a password that the workspace does not know, and a connection that rests longer than the relay's beats
    const client = [
      file('db/ask.cjs', `const { Client } = require('pg')
;(async () => {
  const one = new Client({ connectionString: process.argv[2].replace('//', '//somebody:nothing@') }); await one.connect()
  console.log(JSON.stringify((await one.query('select thing from orders where price > $1', [50])).rows))
  const many = await Promise.all(Array.from({ length: 10 }, async () => { const c = new Client(process.argv[2]); await c.connect(); const { rows } = await c.query("select repeat('x', 5000000) as x"); await c.end(); return rows[0].x.length }))
  console.log('read ' + many.reduce((a, b) => a + b))
  await new Promise((done) => setTimeout(done, 100_000))
  console.log('rested ' + (await one.query('select count(*)::int as n from orders')).rows[0].n)
  await one.end()
})().catch((e) => { console.log('failed ' + e.message); process.exit(1) })
`),
      `cd db && npm init -y > /dev/null && npm install --cache $PWD/cache --registry=${packages}/npm/ pg 2>&1 | tail -n 5; node ask.cjs '${database!}'`,
    ].join('\n')
    expect(await sh(client)).toMatch(/\[\{"thing":"table"\}\][\s\S]*read 50000000[\s\S]*rested 3/)
  } finally {
    company.close()
  }
})
