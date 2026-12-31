/**
 * MCH-7 (#2332) with a real workspace: a cloud run changes a program that has a window and no page, an agent that knows nothing of the change
 * uses it on the workspace's screen, and the run's page plays the film with each line's place in it. The model is scripted, but the agent that
 * tries reads the real window: the till writes its total into its window's title. Needs `NEXGILE_DEV_RUNNERS=provider`; the same way with a
 * page in a browser is `specs-run-try-out.e2e.ts`, the screen in the chat is `../screen-panel.e2e.ts`.
 *
 * - The till counts only the last tea: the second line does not hold, is repaired and holds; the film has the clicks and a picture of each line.
 * - Without the switch the run still ends, and says that there is no screen for the program.
 */
import { writeFileSync } from 'node:fs'
import type { CloudRun, PlatformClient } from '@nexgile/platform-client'
import { autoModeVerdict, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import type { TestOrg } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from '../support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { startFile, writeFile } from './support/demo-apps.ts'
import { projectWith } from './support/run-thread.ts'
import { answered, bash, call, found, isTester } from './support/shop-agents.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const FLAG = 'cloud.desktop_screen'
const KEY = 'TILL'
const LINES = ['Selling one tea shows £2.00', 'Selling two teas shows £4.00'] as const
const TILL = `import tkinter as tk

root = tk.Tk(className='Till')
root.title('Till')
root.geometry('600x400+200+150')
total = 0
shown = tk.Label(root, text='£0.00', font=('DejaVu Sans', 30))

def sell():
    global total
    total = 2
    shown.config(text=f'£{total}.00')
    root.title(f'Till: £{total}.00')

shown.pack(pady=20)
tk.Button(root, text='Sell a tea', font=('DejaVu Sans', 20), command=sell).pack(fill='both', expand=True)
root.mainloop()
`
const build = `${writeFile('till.py', TILL)} && ${startFile({ start: 'python3 till.py', kind: 'window' })}`

/** Uses the till as a person would: it presses the middle of the window, where the button is, and reads the total. */
function useTheTill(body: unknown): FakeTurn {
  const on = (args: Record<string, unknown>) => call(body, /(^|_)computer_use$/, { app: 'Till', ...args })
  const said = answered(body)
  const looked = toolResultTexts(body).map(text => /Screenshot of Till window \S+ "([^"]*)" \((\d+)x(\d+)/.exec(text)).filter(match => match !== null).at(-1)
  const press = () => on({ action: 'click', x: Math.round(Number(looked?.[2]) / 2), y: Math.round(Number(looked?.[3]) * 0.6), target: 'Sell a tea' })
  const reads = (line: number, total: string) => found(body, said.includes(`Till: ${total}`) ? 'holds' : 'does_not_hold', `Sold ${line === 1 ? 'one tea' : 'two teas'}: the till says "${looked?.[1]}".`, { line })
  switch (toolResultTexts(body).length) {
    case 0: return on({ action: 'screenshot' })
    case 1: return press()
    case 2: return on({ action: 'screenshot' })
    case 3: return reads(1, '£2.00')
    case 4: return press()
    case 5: return on({ action: 'screenshot' })
    case 6: return reads(2, '£4.00')
    case 7: return on({ action: 'double_click', x: Math.round(Number(looked?.[2]) / 2), y: Math.round(Number(looked?.[3]) * 0.6), target: 'Sell a tea' })
    case 8: return on({ action: 'screenshot' })
    case 9: return found(body, 'holds', `Pressed the button twice at once: the till says "${looked?.[1]}".`, { also: 'Selling twice at once' })
    case 10: return call(body, /attempt_completion$/, { result: 'Sold teas in the till, one by one and two at once.' })
    default: return { content: 'Done.' }
  }
}

async function runOf(client: PlatformClient, org: TestOrg, runId: string): Promise<CloudRun> {
  return (await client.call('specs.cloudRuns.get', { params: { orgId: org.id, runId } })).run
}

for (const isOn of [true, false]) {
  test(isOn
    ? 'a program with a window is tried out on the workspace\'s screen: what does not hold is repaired, and the run\'s page plays the film'
    : 'with the switch off a program with a window is not tried out, and the run says why', async ({ page, browser: engine, specsTeam, fakeGithub, scriptedModel }, testInfo) => {
    test.setTimeout(900_000)
    const talk: string[] = []
    const answersOfTry: string[] = []
    const model = await scriptedModel((body) => {
      if (isTester(body)) {
        const turn = useTheTill(body)
        talk.push(`${answered(body)}\n> ${JSON.stringify(turn.toolCalls?.[0])}`)
        return turn
      }
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (who !== 'thread') return undefined
      switch (toolResultTexts(body).length) {
        case 0: return bash(body, build)
        case 1: return call(body, /report_step$/, { step: 'tests', state: 'not_possible', summary: 'There are no tests here.' })
        case 2: return call(body, /try_it_out$/, {})
        case 3:
          answersOfTry.push(answered(body))
          return bash(body, isOn ? 'sed -i "s/total = 2$/total += 2/" till.py && git diff --stat' : 'true')
        case 4: return isOn ? call(body, /try_it_out$/, {}) : bash(body, 'true')
        case 5:
          if (isOn) answersOfTry.push(answered(body))
          return bash(body, `git add -A && git commit -qm '${KEY}-1: a till'`)
        case 6: return call(body, /report_to_project$/, { outcome: 'finished', summary: 'The till is built.', did: 'Built and tried out.' })
        default: return { content: 'Reported.' }
      }
    }, { reply: 'OK.' })
    const team = await specsTeam(engine, [])
    const { org } = team
    try {
      // the second agent that checks the code is another step (CWK-3)
      await setFlag('specs.run_check', '--deny-org', org.slug)
      if (isOn) await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
      const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true } }, { resourceClass: 'medium' })
      await startThreadsWithoutAsking(page, route)
      const repo = installed.repositories[0]!
      const client = clientOf(team)
      const { items } = await projectWith(client, org, repo.id, KEY, [{ title: 'A till that counts', purpose: 'The kiosk sells tea.', acceptance: [...LINES] }])
      const { run: asked } = await client.call('specs.cloudRuns.create', { params: { orgId: org.id, key: items[0]!.key }, body: { workspaceId: workspace.id, repositoryId: repo.id, openPullRequest: false } })
      await openShown(page, team, `${specsPaths.item(org.slug, KEY, items[0]!.key)}/runs/${asked.id}`, page.locator('[data-run-did]'))
      const step = page.locator('[data-run-did] > .run-steps [data-run-step="try"]')

      if (!isOn) {
        await expect(step).toContainText('It was not tried out: it is a program with a window, and there is no screen for it here', { timeout: 240_000 })
        await expect.poll(async () => (await runOf(client, org, asked.id)).status, { timeout: 120_000 }).toBe('finished')
        expect(talk).toEqual([])
        return
      }

      const card = page.locator('[data-run-done-when]')
      const results = () => card.locator('ol [data-run-tried]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-run-tried')))
      await expect(card).toBeVisible({ timeout: 300_000 })
      await expect.poll(results, { timeout: 300_000 }).toEqual(['holds', 'holds'])
      expect(answersOfTry[0]).toContain(`- Line 2, "${LINES[1]}": Sold two teas: the till says "Till: £2.00".`)
      expect(answersOfTry[0]).not.toContain('Line 1,')
      await expect(step).toContainText('Sold teas in the till, one by one and two at once.')
      await expect(step).toHaveAttribute('data-state', 'done')
      await expect(card).toContainText('Sold two teas: the till says "Till: £4.00".')

      // Its film, with the place of each line and the clicks that the agent named
      const film = page.locator('[data-run-film-video]')
      await expect(film).toBeVisible({ timeout: 120_000 })
      const { tries: [tried] } = await runOf(client, org, asked.id)
      expect(tried!.extras.map(({ what, sentence }) => [what, sentence])).toEqual([['Selling twice at once', 'Pressed the button twice at once: the till says "Till: £8.00".']])
      expect(tried).toMatchObject({ round: 1, time: 2, state: 'tried', kind: 'web', phone: false, refused: [] })
      const seconds = tried!.lines.map((line) => line.second!)
      expect(seconds[1]).toBeGreaterThanOrEqual(seconds[0]!)
      for (const [i, second] of seconds.entries()) {
        await card.locator(`[data-run-chapter="line-${i + 1}"]`).click()
        await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)).toBe(true)
        const at = await film.evaluate((video: HTMLVideoElement) => { video.pause(); return video.currentTime })
        expect(Math.abs(at - second)).toBeLessThan(1)
        await page.locator('[data-run-film-screen]').screenshot({ path: testInfo.outputPath(`at-line-${i + 1}.png`) })
      }
      await expect(page.locator('[data-run-film]')).toContainText('Sell a tea')
      const kept = await page.request.get(`/api/v1/orgs/${org.id}/cloud-runs/${asked.id}/films/${tried!.film!.id}/video`)
      expect(kept.status()).toBe(200)
      writeFileSync(testInfo.outputPath('film.webm'), await kept.body())
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: testInfo.outputPath('page.png'), fullPage: true })
    } finally {
      const file = testInfo.outputPath('tried.txt')
      writeFileSync(file, [...talk, ...answersOfTry].join('\n\n'))
      await testInfo.attach('what the agent that tried it did', { path: file, contentType: 'text/plain' })
      if (isOn) await setFlag(FLAG, '--remove-allow-org', org.slug)
      await setFlag('specs.run_check', '--remove-deny-org', org.slug)
      await page.close()
      await deleteWorkspaces(org)
    }
  })
}
