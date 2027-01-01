/**
 * CLI-4 (#2373, docs/cloud/ssh.md): a workspace in the terminal and the editor of a person's own computer: the page of the settings, the line in the menus and what
 * it says, and the whole way with the real program (`apps/terminal`), the real `ssh` and a real workspace container.
 *
 * What the line in between does, who gets in and when it ends, is tested with two copies of the platform in `apps/platform-api/test/tunnels.integration.ts`, and the SSH
 * server of the workspace in `apps/cloud-runner/src/tunnels/__tests__/ssh.test.ts`. The switch `cloud.tunnels` is turned on for the test's organisation only.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { inContainer } from './support/door.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { grant } from './support/sources.ts'
import { TerminalComputer } from './support/terminal-program.ts'
import { openAs } from './support/ticket-desk.ts'
import { openFile, SHOP } from './support/vs-code.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const word = (key: string, values?: Record<string, string | number>) => en(`cloud.tunnels.${key}`, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const turned = (org: TestOrg, on: boolean) => Promise.all(['cloud.tunnels', 'cloud.terminal_program'].map((flag) => setFlag(flag, on ? '--allow-org' : '--remove-allow-org', org.slug)))
const onComputer = (page: Page) => page.getByRole('button', { name: en('workbench.vsCode.onComputer') })

test.afterEach(async ({ org }) => { await turned(org, false) })

test('the setting: what it allows, less only after a question, a change of somebody else, and nobody but administrators', async ({ page, browser, signInAs, org, addMember, consoleGuard }) => {
  await turned(org, true)
  await signInAs(page, org.owner.email, `/o/${org.slug}/settings/ssh`)
  const isOn = page.getByRole('switch', { name: word('rule.on') })
  const ownKeys = page.getByRole('switch', { name: word('rule.ownKeys') })
  const dialog = page.getByRole('dialog')
  await expect(isOn).toBeChecked()
  await expect(ownKeys).not.toBeChecked()
  await ownKeys.click()
  await expect(page.getByText(word('rule.saved'))).toBeVisible()
  await expect(ownKeys).toBeChecked()
  await expect(page.getByRole('link', { name: word('rule.guide') })).toHaveAttribute('href', '/guides/workspace-ssh')
  await expectNoSeriousViolations(page)
  await shot(page, 'setting')

  // Less cuts people off, so it is asked; Escape changes nothing
  await isOn.click()
  await expect(dialog.getByRole('heading')).toHaveText(word('rule.offTitle'))
  await expectNoSeriousViolations(page)
  await shot(page, 'setting-off')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(isOn).toBeChecked()

  // Somebody else was faster
  consoleGuard.allow(/status of 409/)
  await asOwner(org, (client) => client.call('tunnels.saveRules', { params: { orgId: org.id }, body: { isOn: false, ownKeys: false } }))
  await isOn.click()
  await dialog.getByRole('button', { name: word('rule.off') }).click()
  await expect(page.getByText(word('rule.changed'))).toBeVisible()
  await expect(isOn).not.toBeChecked()
  await expect(ownKeys).toBeDisabled()
  await isOn.click()
  await expect(isOn).toBeChecked()

  await page.setViewportSize({ width: 375, height: 800 })
  await expectNoSidewaysScroll(page, 'SSH access on a phone')
  await shot(page, 'setting-phone')

  const eddie = await openAs(() => browser.newContext(), await addMember(org, 'editor@acme.test', 'editor').then(() => 'editor@acme.test'), `/o/${org.slug}/settings`)
  await expect(eddie.page.getByRole('link', { name: en('web.settings.general.title') }).or(eddie.page.getByRole('heading', { level: 1 })).first()).toBeVisible()
  await expect(eddie.page.getByRole('link', { name: en('web.titles.sshAccess') })).toHaveCount(0)
  await eddie.context.close()
})

test.describe('with a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.skip(['ssh', 'rsync'].some((program) => spawnSync(program, ['-V']).error !== undefined), 'this needs the ssh of OpenSSH and rsync on this machine')
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  test('the whole way: from the menu to a shell, a port that comes here, and the end when it is switched off', async ({ page, browser, org, fakeGithub, fakeModel, addMember, consoleGuard }) => {
    test.setTimeout(420_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await grant(org, workspace, await addMember(org, 'viewer@acme.test', 'viewer'), 'viewer')
    await openFile(page, 'total.go', 15)
    // Switched off there is no word of it
    await expect(onComputer(page)).toHaveCount(0)
    await turned(org, true)
    const at = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
    await page.goto(at)
    await openFile(page, 'total.go', 15)
    await onComputer(page).click()
    const dialog = page.getByRole('dialog', { name: word('open.title') })
    const command = (name: string) => dialog.locator(`[data-terminal-command="${name}"] pre`)
    const host = (await command('ssh').innerText()).replace(/^ssh /, '')
    expect(host).toMatch(new RegExp(`^[a-z0-9-]+-${workspace.id.slice(-6)}\\.nexgile$`))
    await expect(command('ssh-config')).toHaveText('nexgile cloud ssh-config')
    const link = (await dialog.locator('[data-open-vscode]').getAttribute('href'))!
    expect(link).toMatch(/\/cart\/total\.go:15:\d+$/)
    expect(link).toContain(`vscode://vscode-remote/ssh-remote+${host}/`)
    await expectNoSeriousViolations(page)
    await shot(page, 'dialog')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // Victor only looks: no button
    const victor = await openAs(() => browser.newContext(), 'viewer@acme.test', at)
    await expect(victor.page.locator('[data-workspace-app]')).toBeVisible()
    // he may start no chat: he looks at the one of the owner
    await victor.page.getByTestId('project-threads-button').click()
    await victor.page.getByText('Untitled session').first().click()
    await expect(victor.page.getByRole('button', { name: en('workbench.toggle') })).toBeVisible()
    await openFile(victor.page, 'total.go', 3)
    await expect(onComputer(victor.page)).toHaveCount(0)
    await victor.context.close()

    const computer = new TerminalComputer()
    const session = await page.context().newPage()
    try {
      await computer.signIn(session)
      const config = await computer.run(['cloud', 'ssh-config'])
      expect([config.code, config.out]).toEqual([0, expect.stringContaining('.nexgile')])
      const ssh = (...words: string[]) => computer.other('ssh', ['-F', join(computer.home, '.ssh', 'nexgile', 'config'), ...words])

      // By the name that the page gave, and the file that the link opens is there. The workspace ran before Nexgile Cloud switched the feature on, and does not say
      // that it is off: it asks the platform before it says no
      const file = decodeURIComponent(link.slice(link.indexOf(host) + host.length).replace(/:\d+:\d+$/, ''))
      const first = ssh(host, `grep -c voucher '${file}' && whoami && git -C "$(dirname '${file}')" rev-parse --is-inside-work-tree`)
      expect([await first.code, first.out.trim().split('\n').slice(1)], first.said).toEqual([0, ['nexgile', 'true']])

      // The other programs of the guide: a file there and back, and a shell that goes on without this computer
      const configFile = join(computer.home, '.ssh', 'nexgile', 'config')
      const [mine, back] = ['mine.txt', 'back.txt'].map((name) => join(computer.home, name)) as [string, string]
      computer.put('mine.txt', 'from my computer\n')
      const there = computer.other('scp', ['-F', configFile, mine, `${host}:/data/workspace/mine.txt`])
      expect(await there.code, there.said).toBe(0)
      const here = computer.other('rsync', ['-a', '-e', `ssh -F ${configFile}`, `${host}:/data/workspace/mine.txt`, back])
      expect(await here.code, here.said).toBe(0)
      expect(readFileSync(back, 'utf8')).toBe('from my computer\n')
      const stays = ssh(host, 'tmux new-session -d -s main "sleep 300"')
      expect(await stays.code, stays.said).toBe(0)
      const again = ssh(host, 'tmux list-sessions')
      expect([await again.code, again.out]).toEqual([0, expect.stringMatching(/^main: 1 windows/m)])

      // What is left running goes on without a connection, and ends within half a minute once its person may not be there any more
      const rule = (isOn: boolean) => asOwner(org, (client) => client.call('tunnels.saveRules', { params: { orgId: org.id }, body: { isOn, ownKeys: false } }))
      const beats = () => Number(inContainer(workspace.id, 'cat /data/workspace/left.txt 2>/dev/null | wc -l'))
      expect(await ssh(host, `tmux new -d 'while sleep 0.5; do echo beat >> /data/workspace/left.txt; done'`).code).toBe(0)
      const begun = beats()
      await expect.poll(beats, { timeout: 15_000 }).toBeGreaterThan(begun + 4)
      await rule(false)
      let last = -1
      await expect.poll(() => { const now = beats(), isOver = now === last; last = now; return isOver }, { timeout: 50_000, intervals: [3_000] }).toBe(true)
      await rule(true)

      // A program in the workspace, on this computer
      const serves = ssh(host, `node -e "require('http').createServer((q,s)=>s.end('from the workspace')).listen(8123,'127.0.0.1',()=>console.log('ready'))"`)
      await expect.poll(() => serves.out, { timeout: 60_000 }).toContain('ready')
      // By its id: the person may have workspaces in other organisations of this database
      const forward = computer.start(['cloud', 'forward', workspace.id, '18123:8123', '--json'])
      await expect.poll(() => forward.out + forward.said, { timeout: 60_000 }).toContain('"open"')
      // This computer's own end of the tunnel, never over a network
      // nosemgrep: react-insecure-request
      await expect.poll(async () => await (await fetch('http://127.0.0.1:18123/')).text(), { timeout: 20_000 }).toBe('from the workspace')

      // An administrator switches it off: both end, and the workspace goes on
      await rule(false)
      const since = Date.now()
      expect(await serves.code).not.toBe(0)
      expect(await forward.code).toBe(1)
      expect(Date.now() - since).toBeLessThan(6_000)
      await page.goto(at)
      await openFile(page, 'total.go', 3)
      await expect(onComputer(page)).toHaveCount(0)

      // Who it was, and what, is in the audit log
      const opened = await asOwner(org, (client) => client.call('audit.list', { params: { orgId: org.id }, query: { action: 'workspace.tunnel_opened' } }))
      expect(opened.items.map(({ details }) => `${String(details.kind)} ${String(details.port)}`).sort()).toEqual(['port 8123', ...Array<string>(7).fill('ssh null')])
    } finally {
      await session.close()
      await computer.close()
    }
  })
})
