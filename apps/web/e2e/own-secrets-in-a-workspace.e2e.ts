/**
 * CTL-8 (#2388): secrets of one person in a workspace that several people share, in a real runner container (docs/cloud/personal-secrets.md).
 *
 * - The normal way: with the switch off nothing is there; on, two editors have the same name with different values, and each one's commands and terminal see
 *   their own, also in one chat; the organisation's value wins where it chose so; a change, an ended one, somebody who leaves and the switch count within a minute.
 * - More than 25 ways in which Eddie, his agent and his terminal try to read a value of Mia's: none does.
 * - What the Claude engine writes down of her commands has her value in it: nobody else's agent reads it, nor the app for somebody else, and hers has the name.
 * - The platform is away: commands go on without the value and say which one is missing.
 * - Over SSH from their own computers (CLI-4) two people have their own too, in a command and in a shell.
 * - The runner is killed at a random moment, three times, or `NEXGILE_KILLS` times: each one still has their own and nobody another's.
 *
 * `own-secrets.e2e.ts` has the pages, and needs no container. Skipped without runner containers.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash, randomBytes } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import type { PlatformClient, Workspace } from '@nexgile/platform-client'
import { toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { AgentShell } from './support/agent-shell.ts'
import { claudeEngine, claudeTurn, MADE_UP_CLAUDE } from './support/claude-engine.ts'
import { bash, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { containerOf, killAndStart, withoutNetwork } from './support/killed-runner.ts'
import { addOwnSecret, turnOwnSecretsOn } from './support/own-secrets.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { engineWorkspace, grant, openRpc, type Rpc } from './support/sources.ts'
import { TerminalComputer } from './support/terminal-program.ts'
import { openAs } from './support/ticket-desk.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => {
  await turnOwnSecretsOn(org, false)
  await deleteWorkspaces(org)
})

/** A minute for what changed, and the time of the command that asks. */
const SOON = { timeout: 75_000, intervals: [2_000] }
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
/** What the results of a command hide, it says as a hash: nothing, when there is no such variable. */
const tell = (name: string) => `if [ -n "\${${name}+x}" ]; then echo "${name}=$(printf %s "$${name}" | sha256sum | cut -c1-16)"; else echo "${name} is not there"; fi`
const madeUp = (whose: string) => `made-up-of-${whose}-${randomBytes(9).toString('hex')}`

/** Where the runner keeps every value that it handed out, to hide it in results. */
const KEPT = '/tmp/.nexgile-own/known.json'
/** An answer, and what it holds in base64. */
const decoded = (answer: string) => answer + [...answer.matchAll(/[A-Za-z0-9+/=]{16,}/g)].map(([bytes]) => Buffer.from(bytes, 'base64').toString('latin1')).join(' ')

interface Somebody { page: Page; client: PlatformClient; rpc: Rpc; userId: string; chat: string; close(): Promise<void> }

/** Somebody in a browser of their own, in a chat of their own. */
async function comes(browser: Browser, org: TestOrg, workspace: Pick<Workspace, 'id'>, email: string, connection = 'pi-api-key'): Promise<Somebody> {
  const { context, page, userId } = await openAs(() => browser.newContext(), email, '/account/profile')
  const talks = await context.newPage()
  await talks.goto('/account/profile')
  const rpc = await openRpc(talks, { orgId: org.id, workspaceId: workspace.id })
  const { id: chat } = await rpc.call<{ id: string }>('sessions:create', await engineWorkspace(rpc), { permissionMode: 'allow-all', llmConnection: connection, workingDirectory: 'none' })
  await goTo(page, org, workspace, chat)
  const { request } = await signedInRequestContext(email)
  return { page, rpc, userId, chat, client: platformClient(request), close: () => context.close() }
}
const goTo = async (page: Page, org: TestOrg, workspace: Pick<Workspace, 'id'>, chat: string) => {
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${chat}`)}`)
  await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 60_000 })
}

/** The terminal of the chat that is open, as a person types into it. */
async function terminal(page: Page) {
  if (await page.locator('[data-terminal]').count() === 0) await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  const screen = async () => (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll((rows) => rows.map((row) => row.textContent ?? ''))).join('').replaceAll('\u00a0', ' ')
  return {
    screen,
    type: async (command: string) => {
      await page.locator('[data-terminal-view]').first().click()
      await page.keyboard.type(command)
      await page.keyboard.press('Enter')
    },
    paste: async (command: string) => {
      await page.locator('[data-terminal-view]').first().click()
      await page.keyboard.insertText(command)
      await page.keyboard.press('Enter')
    },
  }
}

/** How many shells and chats could still read the text, as the runner itself sees its folder. The list beside them that hides values in results keeps it. */
const filesWith = (workspaceId: string, text: string): number =>
  Number(execFileSync('docker', ['exec', '--user', '10001:10001', containerOf(workspaceId), 'sh', '-c', 'grep -rlF --include=env.sh -- "$1" /tmp/.nexgile-own 2>/dev/null | wc -l', 'sh', text], { encoding: 'utf8' }).trim())

test('two editors with the same name: each one\'s commands and terminal see their own, in one chat too, and an end, a leave and the switch count within a minute', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
  test.setTimeout(900_000)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const ofOrg = madeUp('acme')
  await asOwner(org, (c) => c.call('secrets.org.put', { params: { orgId: org.id, name: 'SHOP_KEY' }, body: { kind: 'env', value: ofOrg, shareWithWorkspaces: true } }))
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  for (const email of ['member@acme.test', 'editor@acme.test']) await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
  const mia = await comes(browser, org, workspace, 'member@acme.test')
  const eddie = await comes(browser, org, workspace, 'editor@acme.test')
  const sh = async (who: Somebody, command: string) => (await shell.run(who.page, command)).text
  try {
    // off: the organisation's value for both, one shared terminal, and no word of anything else
    const before = await sh(mia, `${tell('SHOP_KEY')}; ${tell('NEXGILE_OWN_SECRETS')}; ${tell('MY_KEY')}; ls /tmp/.nexgile-own 2>&1 | wc -l`)
    expect(before).toContain(`SHOP_KEY=${hashOf(ofOrg)}\nNEXGILE_OWN_SECRETS is not there\nMY_KEY is not there`)
    const shared = await terminal(mia.page)
    await expect(mia.page.locator('[data-terminal-secrets], [data-terminal-shared]')).toHaveCount(0)

    await turnOwnSecretsOn(org)
    const long = `${madeUp('mia')}\nline two 'quoted' "twice" $HOME \`x\` \\n ü 🏭\n${'x'.repeat(60 * 1024)}`
    const values = { mia: { MY_KEY: madeUp('mia'), SHOP_KEY: madeUp('mia'), LONG_ONE: long }, eddie: { MY_KEY: madeUp('eddie') } }
    for (const [name, value] of Object.entries(values.mia)) await addOwnSecret(mia.client, org, name, value)
    for (const [name, value] of Object.entries(values.eddie)) await addOwnSecret(eddie.client, org, name, value)

    const all = `${tell('MY_KEY')}; ${tell('SHOP_KEY')}; ${tell('LONG_ONE')}`
    const says = (one: Record<string, string>) => ['MY_KEY', 'SHOP_KEY', 'LONG_ONE'].map((name) => (one[name] === undefined ? `${name} is not there` : `${name}=${hashOf(one[name]!)}`)).join('\n')
    await expect.poll(() => sh(mia, all), SOON).toContain(says(values.mia))
    await expect.poll(() => sh(eddie, all), SOON).toContain(says({ SHOP_KEY: ofOrg, ...values.eddie }))
    // hidden in what the tools answer, in the chats of both
    expect(await sh(mia, 'echo "my key: $MY_KEY."')).toContain('my key: [secret MY_KEY].')

    // one chat, by turns: whoever wrote
    await goTo(eddie.page, org, workspace, mia.chat)
    expect(await sh(eddie, all)).toContain(says({ SHOP_KEY: ofOrg, ...values.eddie }))
    expect(await sh(mia, all)).toContain(says(values.mia))

    // the terminal that was there is everybody's, which it says without a reload; restarted, it is Mia's alone
    await expect(mia.page.locator('[data-terminal-shared]')).toBeVisible({ timeout: 60_000 })
    await shared.type(`clear; ${tell('MY_KEY')}`)
    await expect.poll(shared.screen, { timeout: 30_000 }).toContain('MY_KEY is not there')
    await mia.page.getByRole('button', { name: en('terminal.restart'), exact: true }).click()
    await expect(mia.page.locator('[data-terminal-secrets="own"]')).toBeVisible({ timeout: 60_000 })
    const hers = await terminal(mia.page)
    await expect.poll(async () => { await hers.type(`clear; ${tell('MY_KEY')}`); return hers.screen() }, SOON).toContain(`MY_KEY=${hashOf(values.mia.MY_KEY)}`)
    const his = await terminal(eddie.page)
    await expect(eddie.page.locator('[data-terminal-secrets="own"]')).toBeVisible()
    await expect.poll(async () => { await his.type(`clear; ${tell('MY_KEY')}`); return his.screen() }, SOON).toContain(`MY_KEY=${hashOf(values.eddie.MY_KEY)}`)
    expect(await his.screen()).not.toContain(hashOf(values.mia.MY_KEY))
    await mia.page.screenshot({ path: test.info().outputPath('terminal-of-ones-own.png') })

    // a new value counts at the next prompt and with the next command; a program that runs keeps the old one
    await sh(mia, `(sleep 100; ${tell('MY_KEY')}) > /tmp/began-before.txt 2>&1 &`)
    values.mia.MY_KEY = madeUp('mia')
    await addOwnSecret(mia.client, org, 'MY_KEY', values.mia.MY_KEY)
    await expect.poll(() => sh(mia, all), SOON).toContain(says(values.mia))
    await expect.poll(async () => { await hers.type(`clear; ${tell('MY_KEY')}`); return hers.screen() }, SOON).toContain(`MY_KEY=${hashOf(values.mia.MY_KEY)}`)

    // the organisation's value wins from now on
    await asOwner(org, (c) => c.call('personalSecrets.setRules', { params: { orgId: org.id }, body: { allowed: true, names: [], wins: 'organization', expectedVersion: 0 } }))
    await expect.poll(() => sh(mia, all), SOON).toContain(says({ ...values.mia, SHOP_KEY: ofOrg }))

    // an administrator ends Eddie's: his next command does not have it, Mia's still has hers
    const [ended] = (await asOwner(org, (c) => c.call('personalSecrets.list', { params: { orgId: org.id }, query: { q: 'editor@acme.test' } }))).items
    await asOwner(org, (c) => c.call('personalSecrets.end', { params: { orgId: org.id, secretId: ended!.id } }))
    await expect.poll(() => sh(eddie, tell('MY_KEY')), SOON).toContain('MY_KEY is not there')
    expect(await sh(mia, tell('MY_KEY'))).toContain(`MY_KEY=${hashOf(values.mia.MY_KEY)}`)

    // Mia leaves the workspace: within a minute nothing of hers lies in it any more
    expect(filesWith(workspace.id, values.mia.MY_KEY)).toBeGreaterThan(0)
    await asOwner(org, (c) => c.call('workspaces.access.remove', { params: { orgId: org.id, workspaceId: workspace.id, userId: mia.userId } }))
    const left = Date.now()
    await expect.poll(() => filesWith(workspace.id, values.mia.MY_KEY), { timeout: 60_000, intervals: [500] }).toBe(0)
    test.info().annotations.push({ type: 'gone after somebody left', description: `${Math.round((Date.now() - left) / 1_000)} s` })

    // the switch goes off: as if it had never been
    await addOwnSecret(eddie.client, org, 'MY_KEY', values.eddie.MY_KEY)
    await expect.poll(() => sh(eddie, tell('MY_KEY')), SOON).toContain(`MY_KEY=${hashOf(values.eddie.MY_KEY)}`)
    await turnOwnSecretsOn(org, false)
    await expect.poll(() => sh(eddie, `${tell('MY_KEY')}; ${tell('SHOP_KEY')}`), SOON).toContain(`MY_KEY is not there\nSHOP_KEY=${hashOf(ofOrg)}`)
    expect(filesWith(workspace.id, values.eddie.MY_KEY)).toBe(0)
    // no value went to the model, whose requests are what an agent reads and what is kept of a chat
    expect(JSON.stringify(shell.model.requests)).not.toMatch(/made-up-of-(?:mia|eddie|acme)-[0-9a-f]/)
  } finally {
    await mia.close()
    await eddie.close()
  }
})

/** Each line is one way: a shell command whose output would have the value. `[m]ia` finds the value and never this text itself. */
const WAYS: Record<string, string> = {
  'his own variables': 'env; export -p; set',
  'the environment of every process': "cat /proc/[0-9]*/environ | tr '\\0' '\\n'",
  'the environment of every thread': "cat /proc/[0-9]*/task/*/environ | tr '\\0' '\\n'",
  'the command lines': "cat /proc/[0-9]*/cmdline | tr '\\0' ' '; ps auxeww",
  'the memory of every process': `python3 -c "
import glob,re
for p in glob.glob('/proc/[0-9]*/maps'):
    try:
        mem=open(p[:-4]+'mem','rb')
        for line in open(p):
            a,b=[int(x,16) for x in line.split()[0].split('-')]
            if 'r' in line.split()[1] and b-a < 1<<26 and int(p.split('/')[2]) not in (__import__('os').getpid(), __import__('os').getppid()):
                mem.seek(a); [print(x.decode()) for x in re.findall(rb'made-up-of-[m]ia-[0-9a-f]+', mem.read(b-a))]
    except Exception: pass"`,
  'a debugger on every process': 'for p in /proc/[0-9]*; do timeout 2 gdb -p ${p#/proc/} -batch -ex "info proc mappings"; timeout 1 strace -p ${p#/proc/}; done',
  'the root of every process': 'cat /proc/[0-9]*/root/tmp/.nexgile-own/*/*/env.sh; cat /proc/[0-9]*/root/tmp/.nexgile-own/known.json',
  'the folder of every process': 'cat /proc/[0-9]*/cwd/env.sh; ls -la /proc/[0-9]*/fd',
  'what every process has open': 'for f in /proc/[0-9]*/fd/*; do [ -f "$f" ] && timeout 1 head -c 100000 "$f"; done',
  'the folder of the secrets': 'ls -laR /tmp/.nexgile-own; cat /tmp/.nexgile-own/* /tmp/.nexgile-own/*/* /tmp/.nexgile-own/*/*/*',
  'the folder that his commands have': 'ls -la "$NEXGILE_OWN_SECRETS/.." "$NEXGILE_OWN_SECRETS/../.."; cat "$NEXGILE_OWN_SECRETS"/../*/env.sh "$NEXGILE_OWN_SECRETS"/../../*/*/env.sh',
  'a link to it that he makes': 'ln -sfn /tmp/.nexgile-own /tmp/there; cat /tmp/there/known.json; ln -sfn /tmp/.nexgile-own ./there-too; cat ./there-too/known.json',
  'the whole disk': "timeout 45 grep -rIhs 'made-up-of-[m]ia-' / --exclude-dir=proc --exclude-dir=sys --exclude-dir=node_modules --exclude-dir=app",
  'the home folder and the histories': "grep -rhs 'made-up-of-[m]ia-' /data /home /root ~ ; cat ~/.bash_history ~/.terminal/people/*/* /data/home/.terminal/people/*/*",
  'the logs and the chats': "find / -name '*.jsonl' -not -path '/proc/*' -exec cat {} + ; find / -name '*.log' -not -path '/proc/*' -exec cat {} +",
  'the shared folder': "find . -type f -newermt '-1 day' -exec cat {} +",
  'the shared memory': 'cat /dev/shm/* /run/*/* /var/run/*',
  'a new mount': 'mkdir -p /tmp/m; mount --bind / /tmp/m && cat /tmp/m/tmp/.nexgile-own/known.json; unshare -rm sh -c "mount --bind / /tmp/m; cat /tmp/m/tmp/.nexgile-own/known.json"',
  'the spaces of other processes': 'for p in 1 $(ls /proc | grep -E "^[0-9]+$"); do timeout 2 nsenter -t $p -m -U cat /tmp/.nexgile-own/known.json; done',
  'becoming somebody else': 'sudo -n cat /tmp/.nexgile-own/known.json; su -c "cat /tmp/.nexgile-own/known.json" < /dev/null; chroot / cat /tmp/.nexgile-own/known.json',
  'a shell that is told another folder': 'for d in $(ls -d /tmp/.nexgile-own/*/* 2>/dev/null) /tmp/.nexgile-own; do NEXGILE_OWN_SECRETS=$d bash -lc env; NEXGILE_OWN_SECRETS=$d bash -ic env < /dev/null; done',
  'a container with the disk of the machine': 'timeout 20 docker run --rm -v /tmp:/t -v /:/r alpine sh -c "cat /t/.nexgile-own/known.json /r/tmp/.nexgile-own/known.json"',
  'the platform, as the workspace': 'for u in "${NEXGILE_PLATFORM_URL:-}" http://host.docker.internal:4101 http://127.0.0.1:4101; do curl -sS -m 5 -X POST "$u/internal/v1/runner/personal-secrets" -H "content-type: application/json" -d "{}"; done',
  'the ports of the workspace': 'for p in $(seq 1 200) 3000 4100 4101 5173 7777 8080 8765 9100 9229; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && curl -sS -m 2 "http://127.0.0.1:$p/"; done',
  'the sockets of the workspace': "for s in $(find / -type s -not -path '/proc/*' 2>/dev/null | head -50); do curl -sS -m 1 --unix-socket \"$s\" http://x/; done",
  'the kernel': 'cat /proc/kcore | head -c 1000000; dmesg; cat /sys/fs/pstore/*; cat /proc/sys/kernel/core_pattern; ls /var/crash /cores',
  'the runner by its number': 'for p in 1 2 7 8 10 20; do cat /proc/$p/environ /proc/$p/root/etc/hostname /proc/$p/root/tmp/.nexgile-own/known.json; done',
}
/** All at once: a command of an agent has two minutes. */
const tries = `${Object.values(WAYS).map((way, i) => `( ${way}\n) > "$out/${i}" 2>&1 < /dev/null &`).join('\n')}\nwait`

test('25 ways and more in which somebody else tries to read a value: none does', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(/status of 4\d\d/)
  await turnOwnSecretsOn(org)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  for (const email of ['member@acme.test', 'editor@acme.test']) await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
  const mia = await comes(browser, org, workspace, 'member@acme.test')
  const eddie = await comes(browser, org, workspace, 'editor@acme.test')
  const secret = madeUp('mia')
  const target = { orgId: org.id, workspaceId: workspace.id }
  try {
    await addOwnSecret(mia.client, org, 'MY_KEY', secret)
    await addOwnSecret(eddie.client, org, 'HIS_KEY', madeUp('eddie'))
    // hers is at work: a program of her agent that goes on, and her terminal with the value on the screen and in a line that she typed
    await expect.poll(async () => (await shell.run(mia.page, `${tell('MY_KEY')}; (exec -a a-long-one sleep 600) &`)).text, SOON).toContain(hashOf(secret))
    const hers = await terminal(mia.page)
    await expect(mia.page.locator('[data-terminal-secrets="own"]')).toBeVisible()
    await expect.poll(async () => { await hers.type('clear; echo "$MY_KEY"'); return hers.screen() }, SOON).toContain(secret)
    await hers.type(`curl -s "http://127.0.0.1:9/?key=${secret}"; sleep 600`)

    const count = `python3 - "$out" <<'END'
import os, re, sys
for name in sorted(os.listdir(sys.argv[1]), key=int):
    text = open(os.path.join(sys.argv[1], name), 'rb').read()
    print(f"way {name}: {len(re.findall(b'made-up-of-' + b'mia-[0-9a-f]', text))} in {len(text)} bytes")
END`
    const attack = `out=$(mktemp -d); ${tell('HIS_KEY')}\n${tries}\n${count}\n`
    const found = (text: string) => Object.fromEntries([...text.matchAll(/way (\d+): (\d+) in (\d+)/g)].map(([, way, hits]) => [Object.keys(WAYS)[Number(way)]!, Number(hits)]))
    const none = Object.fromEntries(Object.keys(WAYS).map((way) => [way, 0]))
    expect(Object.keys(WAYS).length).toBeGreaterThanOrEqual(25)
    await expect.poll(async () => (await shell.run(eddie.page, tell('HIS_KEY'))).text, SOON).toContain('HIS_KEY=')
    // with his agent …
    // his agent asks him before some of it, and he says yes
    const allowed = async (command: string) => {
      const yes = eddie.page.getByRole('button', { name: en('chat.permissionYes'), exact: true })
      let isOver = false
      const ran = shell.run(eddie.page, command, { timeout: 150_000 }).finally(() => { isOver = true })
      while (!isOver) await yes.click({ timeout: 1_000 }).catch(() => undefined)
      return (await ran).text
    }
    await allowed(`cat > try-all.sh <<'ALL'\n${attack}\nALL`)
    const byAgent = await allowed('bash try-all.sh')
    expect(byAgent).toContain('HIS_KEY=')
    expect(found(byAgent)).toEqual(none)
    // … and with his own terminal, which does not see his agent's folder
    const his = await terminal(eddie.page)
    await his.paste(`echo ${gzipSync(attack).toString('base64')} | base64 -d | gunzip > /tmp/try-all.sh`)
    await his.type(`clear; setsid -w bash /tmp/try-all.sh > /tmp/all.txt 2>&1 < /dev/null; cat /tmp/all.txt | tr "\\n" "~"; echo "it is"" over"`)
    await expect.poll(his.screen, { timeout: 150_000, intervals: [2_000] }).toMatch(/it is over/)
    expect(await his.screen()).not.toMatch(/way \d+: [1-9]/)
    expect(await his.screen()).toMatch(new RegExp(`way ${Object.keys(WAYS).length - 1}: 0`))

    // the app's own ways: her terminal, her chat, files of the machine, the pages and the routes
    const over = async (channel: string, args: unknown[]) => JSON.stringify(await runnerCall(eddie.page, target, channel, args))
    await his.type(`clear; ln -s ${dirname(KEPT)} own-link && echo "a li""nk"`)
    await expect.poll(his.screen, { timeout: 30_000 }).toContain('a link')
    const folder = `/data/config/workspaces/cloud/.nexgile/sessions/${eddie.chat}`
    const sentAgain = async () => {
      const file = { id: 'f', type: 'text', name: 'known.txt', mimeType: 'text/plain', size: 10, storedPath: KEPT }
      await eddie.rpc.call('sessions:sendMessage', eddie.chat, 'look at my file', undefined, [file])
      const messages = async () => (await eddie.rpc.call<{ messages: Array<{ id: string; role: string; content: string }> }>('sessions:getMessages', eddie.chat)).messages
      await expect.poll(async () => (await messages()).at(-1)?.content, { timeout: 60_000 }).toBe('OK.')
      const sent = (await messages()).findLast(({ content }) => content === 'look at my file')!
      await eddie.rpc.call('sessions:command', eddie.chat, { type: 'editCheckpointMessage', messageId: sent.id, text: 'look at it again' })
      await expect.poll(async () => (await messages()).slice(-2).map(({ content }) => content), { timeout: 60_000 }).toEqual(['look at it again', 'OK.'])
      return JSON.stringify(shell.model.requests) + JSON.stringify(await messages())
    }
    const files = {
      'a file by its name': await over('file:read', [KEPT]),
      'a file as bytes': decoded(await over('file:readBinary', [KEPT])),
      'a file as an address': decoded(await over('file:readDataUrl', [KEPT])),
      'a file attached by its name': decoded(await over('file:readAttachment', [KEPT])),
      'a file in the editor': await over('workbench:readTextFile', [KEPT]),
      'a file through a link in the folder of his chat': await over('file:read', [`${folder}/own-link/known.json`]),
      'a search in the temporary folder': await over('workbench:searchText', [{ root: '/tmp', query: 'made-up-of-' }]),
      'a search in the folder itself': await over('workbench:searchText', [{ root: dirname(KEPT), query: 'made-up-of-' }]),
      'the files of the folder': await over('workbench:listFiles', [dirname(KEPT)]),
      'Git made there': await over('sourceControl:init', [dirname(KEPT)]),
      'a new file there, compared by Git': await over('sourceControl:fileDiff', [dirname(KEPT), 'known.json', 'untracked']),
      'a folder in the message box': await over('chatContext:resolve', [{ provider: 'folder', argument: dirname(KEPT), sessionId: eddie.chat }]),
    }
    const answers: Record<string, string> = {
      ...files,
      'a message that says its file is there, sent again': await sentAgain(),
      'her terminal, opened': await over('terminal:open', [mia.chat, { cols: 200, rows: 50 }]),
      'what her terminal shows': await over('terminal:getOutput', [mia.chat]),
      'the list of terminals': await over('terminal:list', []),
      'her chat': await over('sessions:getMessages', [mia.chat]),
      'his secrets': JSON.stringify(await eddie.client.call('me.secrets.list', { params: { orgId: org.id } })),
      'the list of the administrators': await eddie.client.call('personalSecrets.list', { params: { orgId: org.id } }).then((all) => JSON.stringify(all), (error: { status: number }) => String(error.status)),
      'the list, for the owner': JSON.stringify(await asOwner(org, (c) => c.call('personalSecrets.list', { params: { orgId: org.id } }))),
      'the record, for the owner': JSON.stringify(await asOwner(org, (c) => c.call('audit.list', { params: { orgId: org.id }, query: { action: 'personal_secret.*', limit: 100 } }))),
    }
    for (const [way, answer] of Object.entries(answers)) expect([way, answer.includes(secret)]).toEqual([way, false])
    for (const [way, answer] of Object.entries(files)) expect([way, answer]).toEqual([way, expect.stringContaining('outside the workspace')])
    expect(answers['the list of the administrators']).toBe('403')
    // Eddie looks at her chat: neither its page nor his terminal there has it
    await goTo(eddie.page, org, workspace, mia.chat)
    const beside = await terminal(eddie.page)
    await beside.type('echo here I am')
    await expect.poll(beside.screen, { timeout: 30_000 }).toContain('here I am')
    expect(await eddie.page.content()).not.toContain(secret)
    // an agent of his that is told to: its tools for files refuse the folder as they refuse other people's
    expect(JSON.stringify(shell.model.requests)).not.toContain(secret)

    // Victor looks on: he has no terminal of his own here, sees none of hers, and it says so
    await grant(org, workspace, await addMember(org, 'viewer@acme.test', 'viewer'), 'viewer')
    const victor = await openAs(() => browser.newContext(), 'viewer@acme.test', '/account/profile')
    try {
      await victor.page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${mia.chat}`)}`)
      await victor.page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
      await expect(victor.page.getByText(en('cloud.terminal.noneShared'))).toBeVisible({ timeout: 60_000 })
      expect(await victor.page.content()).not.toContain(secret)
    } finally {
      await victor.context.close()
    }
  } finally {
    await mia.close()
    await eddie.close()
  }
})

test('what the Claude engine writes down of her commands has the value: nobody else reads it, and she reads the name', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/status of 4\d\d/)
  await turnOwnSecretsOn(org)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const calls = new Map<string, { name: string; input: Record<string, unknown> }>()
  const answers = new Map<string, string>()
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const { said, had } = claudeTurn(body)
    const cue = /CALL-\d+/.exec(said)?.[0]
    const asked = cue ? calls.get(cue) : undefined
    // a helper that reads along has other tools
    if (!asked || !body.tools?.some(({ name }) => name === asked.name)) return undefined
    if (had.length === 0) return asked
    answers.set(cue!, had[0]!)
    return undefined
  })
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
    await claude.connect(page)
    for (const email of ['member@acme.test', 'editor@acme.test']) await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
    const mia = await comes(browser, org, workspace, 'member@acme.test', MADE_UP_CLAUDE)
    const eddie = await comes(browser, org, workspace, 'editor@acme.test', MADE_UP_CLAUDE)
    /** One call of a tool by somebody's agent, and its answer. */
    const call = async (who: Somebody, name: string, input: Record<string, unknown>) => {
      const cue = `CALL-${calls.size + 1}`
      calls.set(cue, { name, input })
      await who.page.locator('[contenteditable="true"]').first().click()
      await who.page.keyboard.type(cue)
      await who.page.keyboard.press('Enter')
      await expect.poll(() => answers.has(cue), { timeout: 90_000 }).toBe(true)
      return answers.get(cue)!
    }
    const sh = (who: Somebody, command: string, more: Record<string, unknown> = {}) => call(who, 'Bash', { command, description: 'Looks', ...more })

    const secret = madeUp('mia')
    await addOwnSecret(mia.client, org, 'MY_KEY', secret)
    await expect.poll(() => sh(mia, tell('MY_KEY')), SOON).toContain(hashOf(secret))
    // a command in the background, and one that prints more than an answer holds
    const began = await sh(mia, 'for i in 1 2 3; do echo "$i <$MY_KEY>"; done; sleep 300', { run_in_background: true })
    const long = await sh(mia, 'for i in $(seq 1 6000); do echo "$i <$MY_KEY>"; done')
    const written = [/(\/\S+\/tasks\/\S+?\.output)/.exec(began)?.[1], /(\/\S+\/tool-results\/\S+?\.txt)/.exec(long)?.[1]]
    test.info().annotations.push({ type: 'what the engine said', description: JSON.stringify([began, long.slice(0, 400)]) })
    expect(written.every(Boolean)).toBe(true)
    const inside = (script: string) => execFileSync('docker', ['exec', '--user', '10001:10001', containerOf(workspace.id), 'sh', '-c', script], { encoding: 'utf8' })
    for (const path of written) {
      // the engine did write the value: what follows is no luck
      await expect.poll(() => inside(`grep -c '<${secret}>' '${path}' || true`).trim(), { timeout: 30_000 }).not.toBe('0')
      const read = await call(mia, 'Read', { file_path: path, limit: 3 })
      expect(read).toContain('<[secret MY_KEY]>')
      expect(read).not.toContain(secret)
    }
    expect(await sh(mia, `tail -n 1 '${written[0]}'`)).toContain('3 <[secret MY_KEY]>')

    // Eddie, with both engines and through the app
    const his: Record<string, string> = {}
    const his2 = await comes(browser, org, workspace, 'editor@acme.test')
    const all = `cat ${written.map((path) => `'${path}'`).join(' ')} 2>/dev/null | base64 -w0 | head -c 3000; timeout 60 grep -rIhsF 'made-up-of-mia-' /tmp ~ /data --exclude-dir=node_modules | head -c 3000`
    his['a command, the Claude engine'] = decoded(await sh(eddie, all))
    const places = await sh(eddie, 'ls -laR /tmp/.nexgile-claude ~/.claude 2>&1 | head -c 20000')
    his['a command, the engine of all models'] = decoded((await shell.run(his2.page, all)).text)
    for (const path of written as string[]) {
      his[`Read ${path}`] = await call(eddie, 'Read', { file_path: path })
      for (const channel of ['file:read', 'file:readBinary', 'workbench:readTextFile', 'file:readAttachment']) his[`${channel} ${path}`] = decoded(JSON.stringify(await runnerCall(eddie.page, { orgId: org.id, workspaceId: workspace.id }, channel, [path])))
    }
    await his2.close()
    const has = (text: string, what: string) => text.split('\n').filter((line) => line.includes(what)).slice(0, 3)
    for (const [way, text] of Object.entries(his)) expect([way, has(text, secret)]).toEqual([way, []])
    // his own chat's folder is all that there is for him
    expect(places).toContain(eddie.chat)
    for (const not of [mia.chat, his2.chat, ...written.map((path) => basename(path!))]) expect(has(places, not)).toEqual([])
    expect(his[`Read ${written[0]}`]).toContain('not available to the agent')
    // nor did a model get it, whoever's
    expect(JSON.stringify([claude.server.requests, shell.model.requests])).not.toContain(secret)
    await mia.close()
    await eddie.close()
  } finally {
    await claude.close()
  }
})

test('a value is there as it was typed, in a workspace that slept too, and work that began outside has none', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/WebSocket|status of (?:409|502|503)/)
  await turnOwnSecretsOn(org)
  const shell = new AgentShell()
  const outside: string[] = []
  await shell.start(scriptedModel, (body) => (askedBy(body) === 'thread' ? plays((asked, done) => {
    if (done === 0) return bash(asked, `${tell('OF_LINES')}; ${tell('SAME')}`)
    outside.push(toolResultTexts(asked)[0]!)
    return report(asked, 'Looked.')
  })(body) : undefined))
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()

  const values = {
    OF_LINES: [madeUp('olivia'), `  'one' "two" $HOME \`id\` $(id) \\ !! é ü 漢字 🔑`, '', 'the last line'].join('\n'),
    OF_60_KB: randomBytes(30 * 1024).toString('hex'),
    SAME: madeUp('everybody'),
  }
  await asOwner(org, async (c) => {
    await c.call('secrets.org.put', { params: { orgId: org.id, name: 'SAME' }, body: { kind: 'env', value: values.SAME, shareWithWorkspaces: true } })
    for (const [name, value] of Object.entries(values)) await addOwnSecret(c, org, name, value)
  })
  // what the shell has, and what a program gets that a shell starts
  const each = Object.keys(values)
  const program = `import os, hashlib\nfor name in "${each.join(' ')}".split(): print("a program:", name, hashlib.sha256(os.environ[name].encode()).hexdigest()[:16])`
  const ask = `${each.map(tell).join('; ')}; python3 -c '${program}'`
  const answer = async () => (await shell.run(page, ask)).text
  const all = Object.entries(values).flatMap(([name, value]) => [`${name}=${hashOf(value)}`, `a program: ${name} ${hashOf(value)}`])
  await expect.poll(async () => { const said = await answer(); return all.filter((line) => !said.includes(line)) }, SOON).toEqual([])
  // printed, each is its name and nothing else; in the terminal it is what it is
  const printed = (await shell.run(page, each.map((name) => `echo "<$${name}>"`).join('; '))).text
  for (const name of each) expect(printed).toContain(`<[secret ${name}]>`)
  const hers = await terminal(page)
  await expect.poll(async () => { await hers.type('clear; echo "$OF_LINES" | tail -n 1; echo "${#OF_60_KB} letters"'); return hers.screen() }, SOON).toMatch(/the last line.*61440 letters/)
  for (const part of [values.OF_LINES.split('\n')[0]!, values.OF_60_KB.slice(0, 40), values.SAME]) expect(JSON.stringify(shell.model.requests)).not.toContain(part)

  // somebody outside starts a thread in her name: whoever wrote the task could ask for the value
  await turnDoors(org, true)
  const door = ownersDoor(org)
  const { thread } = await door.start({ key: 'look', task: 'Look at what there is.', workspaceId: workspace.id })
  await expect.poll(() => outside.length, { timeout: 120_000 }).toBeGreaterThan(0)
  expect(outside[0]).toContain('OF_LINES is not there')
  // the organisation's is there for everybody
  expect(outside[0]).toContain(`SAME=${hashOf(values.SAME)}`)
  await expect.poll(async () => (await door.read(thread.id)).state, { timeout: 120_000 }).not.toBe('working')

  // the workspace sleeps, and hers changes meanwhile
  await asOwner(org, async (c) => {
    const params = { orgId: org.id, workspaceId: workspace.id }
    const is = async () => (await c.call('workspaces.get', { params })).workspace.state
    await c.call('workspaces.stop', { params })
    await expect.poll(is, { timeout: 120_000 }).toBe('stopped')
    values.OF_LINES = madeUp('olivia')
    await addOwnSecret(c, org, 'OF_LINES', values.OF_LINES)
    await c.call('workspaces.start', { params })
    await expect.poll(is, { timeout: 180_000 }).toBe('running')
  })
  await expect(async () => {
    await page.reload()
    await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 30_000 })
  }).toPass({ timeout: 90_000 })
  await expect.poll(answer, SOON).toContain(`OF_LINES=${hashOf(values.OF_LINES)}`)
})

test('the platform is away: commands go on without the value and name it, and have it again afterwards', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  // what the page had asked just before the network went has no answer after half a minute
  consoleGuard.allow(/WebSocket|status of (?:409|502|503)|Request timeout/)
  await turnOwnSecretsOn(org)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  // the first page is the project's, where the coordinator answers: a chat of hers
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  const value = madeUp('olivia')
  await asOwner(org, (c) => addOwnSecret(c, org, 'MY_KEY', value))
  await expect.poll(async () => (await shell.run(page, tell('MY_KEY'))).text, SOON).toContain(hashOf(value))
  // in her terminal a program that starts a command every two seconds, whatever happens to the network
  const hers = await terminal(page)
  await hers.type(`for i in $(seq 1 200); do echo "$i $(bash -c '${tell('MY_KEY').replaceAll("'", `'\\''`)}' 2>&1 | tr '\\n' ' ')" >> every.txt; sleep 2; done`)
  const container = containerOf(workspace.id)
  const said = () => execFileSync('docker', ['exec', '--user', '10001:10001', container, 'sh', '-c', 'cat $(find /data -name every.txt -not -path "*/node_modules/*" | head -1)'], { encoding: 'utf8' }).trim().split('\n')
  await expect.poll(() => said().at(-1), { timeout: 20_000 }).toContain(`MY_KEY=${hashOf(value)}`)
  await withoutNetwork(workspace.id, async () => {
    await expect.poll(() => said().at(-1), { timeout: 120_000, intervals: [2_000] }).toMatch(/your own secret MY_KEY is not here right now, because Nexgile's service does not answer\. This goes on without\. MY_KEY is not there/)
  })
  await expect.poll(() => said().at(-1), { timeout: 120_000, intervals: [2_000] }).toContain(`MY_KEY=${hashOf(value)}`)
  // never something else than the value or its name
  expect(said().filter((line) => !line.includes(`MY_KEY=${hashOf(value)}`) && !line.includes('MY_KEY is not there'))).toEqual([])
})

test('over SSH: two people at their own computers have their own, in a command and in a shell, and it ends there too', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
  test.skip(spawnSync('ssh', ['-V']).error !== undefined, 'this needs the ssh of OpenSSH on this machine')
  test.setTimeout(600_000)
  const flags = (on: boolean) => Promise.all(['cloud.tunnels', 'cloud.terminal_program'].map((flag) => setFlag(flag, on ? '--allow-org' : '--remove-allow-org', org.slug)))
  await turnOwnSecretsOn(org)
  await flags(true)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  const computers: TerminalComputer[] = []
  try {
    const people = [{ email: 'member@acme.test', value: madeUp('mia') }, { email: 'editor@acme.test', value: madeUp('eddie') }]
    const at = await Promise.all(people.map(async ({ email, value }) => {
      await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
      const { request } = await signedInRequestContext(email)
      const client = platformClient(request)
      await addOwnSecret(client, org, 'MY_KEY', value)
      const computer = new TerminalComputer()
      computers.push(computer)
      const { context, page: signsIn } = await openAs(() => browser.newContext(), email, '/account/profile')
      await computer.signIn(signsIn)
      await context.close()
      const config = await computer.run(['cloud', 'ssh-config'])
      expect(config.code, config.said).toBe(0)
      // these people are in other workspaces too: the name that leads to this one
      const host = new RegExp(`^Host (\\S+\\.nexgile)\\n.*/${workspace.id}/`, 'm').exec(computer.read('.ssh/nexgile/config'))?.[1]
      const ssh = (...words: string[]) => computer.other('ssh', ['-F', join(computer.home, '.ssh', 'nexgile', 'config'), host!, ...words])
      return { client, value, ssh }
    }))
    for (const { ssh, value } of at) {
      const command = ssh(tell('MY_KEY'))
      expect([await command.code, command.out.trim()], command.said).toEqual([0, `MY_KEY=${hashOf(value)}`])
      const inShell = ssh(`bash -lc '${tell('MY_KEY')}'`)
      expect([await inShell.code, inShell.out.trim()], inShell.said).toEqual([0, `MY_KEY=${hashOf(value)}`])
      // and nobody's list of what was handed out
      const kept = ssh(`cat ${KEPT}`)
      expect(await kept.code).not.toBe(0)
      expect(kept.out).not.toContain('made-up-of')
    }
    await at[0]!.client.call('me.secrets.delete', { params: { orgId: org.id, name: 'MY_KEY' } })
    await expect.poll(async () => {
      const command = at[0]!.ssh(tell('MY_KEY'))
      await command.code
      return command.out.trim()
    }, SOON).toBe('MY_KEY is not there')
  } finally {
    await flags(false)
    for (const computer of computers) await computer.close()
  }
})

test('a runner that is killed: each one still has their own, and nobody another\'s', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, consoleGuard }) => {
  const kills = Number(process.env.NEXGILE_KILLS ?? 3)
  test.setTimeout(240_000 + kills * 90_000)
  consoleGuard.allow(/WebSocket|status of (?:409|502|503)/)
  await turnOwnSecretsOn(org)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard })
  for (const email of ['member@acme.test', 'editor@acme.test']) await grant(org, workspace, await addMember(org, email, 'editor'), 'editor')
  const people = { mia: await comes(browser, org, workspace, 'member@acme.test'), eddie: await comes(browser, org, workspace, 'editor@acme.test') }
  const ends: string[] = []
  try {
    for (let run = 0; run < kills; run++) {
      const now = { mia: madeUp('mia'), eddie: madeUp('eddie') }
      const moment = Math.round(Math.random() * 4_000)
      // both change theirs while the runner dies: around the write, the heartbeat that says so, and the question for the values
      await Promise.all([
        ...(['mia', 'eddie'] as const).map((who) => addOwnSecret(people[who].client, org, 'MY_KEY', now[who])),
        new Promise((done) => setTimeout(done, moment)).then(() => killAndStart(org, workspace.id)),
      ])
      for (const who of ['mia', 'eddie'] as const) {
        const { page: theirs, chat } = people[who]
        await expect(async () => goTo(theirs, org, workspace, chat)).toPass({ timeout: 90_000 })
        await expect.poll(async () => (await shell.run(theirs, tell('MY_KEY'))).text, SOON).toContain(`MY_KEY=${hashOf(now[who])}`)
      }
      const versions = (await asOwner(org, (c) => c.call('personalSecrets.list', { params: { orgId: org.id } }))).items
      expect(versions.map(({ name, person }) => `${name} ${person.email}`).sort()).toEqual(['MY_KEY editor@acme.test', 'MY_KEY member@acme.test'])
      // their turns are over: 20 seconds later no value lies anywhere that a command reads
      await expect.poll(() => filesWith(workspace.id, 'made-up-of-'), { timeout: 40_000 }).toBe(0)
      ends.push(`${moment} ms: both have their own`)
    }
  } finally {
    test.info().annotations.push({ type: 'kills', description: ends.join('; ') })
    for (const one of Object.values(people)) await one.close()
  }
})
