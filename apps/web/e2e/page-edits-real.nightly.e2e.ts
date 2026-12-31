/**
 * SHW-5's twenty made-up changes with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key): the
 * page of the made-up shop is changed by hand in four kinds of projects, sent to the chat, and the agent writes it into the code. At least 18 must be the
 * same on the page of the code afterwards, and no style may stand on an element. `page-edits.e2e.ts` has the same way with a scripted model.
 *
 * It prints the calls, the tokens and the seconds. In runner containers only (`NEXGILE_DEV_RUNNERS=provider`).
 */
import { SHOP_CHANGES, shopFiles } from '../../../packages/browser-host/src/__tests__/shop-page.ts'
import { setFlag } from './support/admin.ts'
import { inContainer } from './support/door.ts'
import { expect, test } from './support/fixtures.ts'
import { giveBack, haveBrowser, newChat, openPanel, sessionBrowserId } from './support/live-view.ts'
import { loadUntilShown } from './support/load.ts'
import { cardOf, changeByHand, DRAWN_BY_HAND, drawnValues, openShop, PAGE_EDITS } from './support/page-edits.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const KINDS = ['css', 'modules', 'utility', 'styled'] as const

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ actionTimeout: 30_000 })
test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

test('a real model writes twenty changes by hand into four kinds of projects @nightly', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(30 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await setFlag(PAGE_EDITS, '--enabled', 'true', '--allow-org', org.slug)
  const files = Object.assign({}, ...KINDS.map(kind => Object.fromEntries(Object.entries(shopFiles(kind)).map(([name, text]) => [`${kind}/${name}`, text]))))
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...realModel, seesImages: false }, guard: consoleGuard }, { files })
  const target = { orgId: org.id, workspaceId: workspace.id }
  const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
  const wrong: string[] = []
  const from = Date.now()
  let questions = 0
  const projectPage = page.url()
  for (const [at, kind] of KINDS.entries()) {
    if (at > 0) await loadUntilShown(page, () => page.goto(projectPage), page.getByTestId('project-threads-button'), { timeout: 60_000 })
    const sessionId = await newChat(page)
    await openPanel(page)
    const id = await sessionBrowserId(page, target, sessionId)
    const url = await openShop(page, target, id, { folder: kind, port: 3001 + at })
    for (const one of SHOP_CHANGES) await changeByHand(page, target, id, one)
    await giveBack(page)
    const before = realModel.proxy.responses.length
    await cardOf(page).getByRole('button', { name: en('browser.edits.send') }).click()
    await expect(async () => {
      if (await allow.count() > 0) {
        questions++
        await allow.click()
      }
      expect(realModel.proxy.responses.length).toBeGreaterThan(before + 2)
      expect(realModel.proxy.responses.at(-1)).toMatchObject({ toolCalls: 0 })
      await expect(page.getByTestId('status-bar-agent')).toHaveAttribute('data-agent', 'idle', { timeout: 500 })
    }).toPass({ timeout: 6 * 60_000, intervals: [500] })
    await haveBrowser(page, target, id)
    expect((await runnerCall(page, target, 'browser-pane:navigate', [id, url])).kind).toBe('result')
    const now = await drawnValues(page, target, id)
    for (const [which, one] of SHOP_CHANGES.entries()) if (now[which] !== DRAWN_BY_HAND[which]) wrong.push(`${kind}: ${one.what} is ${now[which]}, not ${DRAWN_BY_HAND[which]}`)
    const written = inContainer(workspace.id, `git -C /data/workspace/${installed.repositories[0]!.fullName} diff -U0 -- ${kind}`)
    console.log(`[shw-5] ${kind}:\n${written.split('\n').filter(line => /^[+-](?![+-])/.test(line)).join('\n')}`)
    expect.soft(written, `${kind}: a style on an element`).not.toMatch(/^\+.*style=/m)
  }
  const calls = realModel.proxy.responses
  const sum = (of: 'input' | 'cached' | 'output') => calls.reduce((all, call) => all + (call.usage?.[of] ?? 0), 0)
  console.log(`[shw-5] ${realModel.upstreamModel}: ${20 - wrong.length} of 20 the same, ${calls.length} calls, ${sum('input')} tokens read (${sum('cached')} of them from the cache), ${sum('output')} written, ${Math.round((Date.now() - from) / 1000)} s, ${questions} questions to the person${wrong.length > 0 ? `\n${wrong.join('\n')}` : ''}`)
  expect(wrong.length, wrong.join('; ')).toBeLessThanOrEqual(2)
})
