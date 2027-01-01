/**
 * The makers of models that stand ready to choose for a shared connection (BLD-1, #2200), behind `studio.gaps.mdl`: the same list as in the Console of a Runtime, and
 * what each maker says about the texts that it gets, before somebody types a key. No maker is asked here: Cohere answers like OpenAI, whose keys are not tried.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { CreateAiConnectionBody } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { setGaps } from './studio/support/studio.ts'

const field = (scope: Locator, name: string) => scope.locator(`[data-ai-field="${name}"]`)
const adding = (page: Page) => page.locator('[data-settings-dialog="add-ai-connection"]')
const facts = (page: Page, maker: string) => page.locator(`[data-ai-maker="${maker}"]`)

async function openForm(page: Page, slug: string): Promise<Locator> {
  await page.goto(`/o/${slug}/settings/ai`)
  await expect(page.locator('[data-ai-policy-form]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-ai-control="add"]').click()
  await expect(field(adding(page), 'preset')).toBeFocused()
  return adding(page)
}
/** In both themes, wide and on two phones: nothing is wider than the page, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      expect(await adding(page).evaluate((one) => [one, ...one.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'auto').length)).toBe(0)
      await expectNoSeriousViolations(page)
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test.describe('the makers that are ready to choose', () => {
  test.beforeEach(async ({ page, org }) => {
    await signInAs(page, 'owner@acme.test')
    await setGaps(page.request, org, 'mdl', true)
  })
  test.afterEach(async ({ page, org }) => {
    await setGaps(page.request, org, 'mdl', false)
  })

  test('each with what it can and where the data goes, before the key; one is added with the keyboard alone', async ({ page, org }) => {
    test.setTimeout(180_000)
    const form = await openForm(page, org.slug)
    const ready = form.locator(`optgroup[label="${en('web.settings.ai.maker.ready')}"] option`)
    await expect(ready).toHaveText(['Google AI Studio', 'DeepSeek', 'Groq', 'Hugging Face', 'Nvidia NIM', 'xAI (Grok)', 'OpenAI', 'OpenAI EU', 'OpenAI US', 'Mistral', 'Cohere', 'OpenRouter', 'Together'])
    await field(form, 'preset').selectOption('groq')
    const groq = facts(page, 'groq')
    await expect(groq).toContainText('Into: United States and other countries.')
    await expect(groq.getByRole('link', { name: en('web.settings.ai.maker.says') })).toHaveCount(3)
    await expect(form.getByRole('link', { name: en('web.settings.ai.maker.keyAt', { name: 'Groq' }) })).toHaveAttribute('href', 'https://console.groq.com/keys')
    await looksRight(page)
    if (process.env.BLD1_PHOTOS) await page.screenshot({ path: `${process.env.BLD1_PHOTOS}/studio.png` })

    // a provider of which nobody has read this says nothing of it
    await field(form, 'preset').selectOption('cerebras')
    await expect(page.locator('[data-ai-maker]')).toHaveCount(0)

    // the key says whose it is, and with a server of one's own nothing holds that the maker says of its service
    await field(form, 'preset').selectOption('groq')
    await field(form, 'preset').selectOption('nvidia')
    await expect(facts(page, 'nvidia-nim').locator('[data-ai-only-tries]')).toBeVisible()
    await form.locator('[data-ai-more]').click()
    await field(form, 'baseUrl').fill('https://models.example.com/v1')
    await expect(facts(page, 'nvidia-nim')).toContainText(en('web.settings.ai.maker.learnsOwn'))
    await expect(facts(page, 'nvidia-nim').locator('[data-ai-only-tries]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)

    // with the keyboard alone: Cohere names no models, so one of ours is chosen
    await page.locator('[data-ai-control="add"]').press('Enter')
    await expect(field(form, 'preset')).toBeFocused()
    await page.keyboard.type('Cohere')
    await expect(facts(page, 'cohere')).toBeVisible()
    const key = `co-${randomBytes(24).toString('base64url')}`
    await page.keyboard.press('Tab')
    await expect(field(form, 'apiKey')).toBeFocused()
    await page.keyboard.type(key)
    await page.keyboard.press('Enter')
    await expect(field(form, 'models')).toHaveAttribute('aria-invalid', 'true')
    const model = form.locator('[data-ai-known-model]').first()
    const name = (await model.getAttribute('data-ai-known-model'))!
    await model.press('Enter')
    await expect(field(form, 'models')).toHaveValue(name)
    await form.locator('[data-ai-connection-save]').press('Enter')
    await expect(form).toHaveCount(0, { timeout: 30_000 })
    const client = platformClient(page.request)
    const { items } = await client.call('ai.connections.list', { params: { orgId: org.id } })
    expect(items).toMatchObject([{ name: 'Cohere', presetId: 'cohere', providerType: 'pi_compat', models: [name], keyLast4: key.slice(-4) }])
    for (const text of [page.url(), await page.content(), await browserStorageText(page)]) expect(text).not.toContain(key)
  })

  test('without the switch the form is as before, the server refuses them, and one that is there stays', async ({ page, org }) => {
    test.setTimeout(120_000)
    const client = platformClient(page.request)
    const body: CreateAiConnectionBody = { slug: 'cohere-lab', name: 'Cohere of the lab', presetId: 'cohere', providerType: 'pi_compat', models: ['command-a-03-2025'], workspaceScope: 'all', apiKey: `co-${randomBytes(24).toString('base64url')}` }
    await client.call('ai.connections.create', { params: { orgId: org.id }, body })
    await setGaps(page.request, org, 'mdl', false)
    const refused = await client.call('ai.connections.create', { params: { orgId: org.id }, body: { ...body, slug: 'cohere-two' } }).then(() => null, (error: { status: number; details?: unknown }) => error)
    expect([refused?.status, refused?.details]).toEqual([400, [{ path: 'body.presetId', message: 'cloud.ai.unknownProvider' }]])
    const form = await openForm(page, org.slug)
    await expect(form.locator('optgroup')).toHaveCount(1)
    for (const preset of ['nvidia', 'cohere', 'together']) await expect(form.locator(`option[value="${preset}"]`)).toHaveCount(0)
    await field(form, 'preset').selectOption('groq')
    await expect(page.locator('[data-ai-maker]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    const row = page.locator('[data-settings-table="ai-connections"] tbody tr').filter({ hasText: 'Cohere of the lab' })
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: /Edit/ }).first().click()
    const edit = page.locator('[data-settings-dialog="edit-ai-connection"]')
    await expect(field(edit, 'preset').locator('option:checked')).toHaveText('Cohere')
  })
})
