/**
 * PRV-05: the API key screen still offers Groq, Cerebras, Hugging Face (retired
 * in the reference app) and OpenCode's own (➕) providers under their labels,
 * and lists each Pi provider's models in the Best / Balanced / Fast pickers.
 * Adding and chatting are covered against the real setup handler and the Pi
 * provider adapters (kept-providers-setup.test.ts, kept-providers-chat.test.ts),
 * since a real key is needed to talk to the providers themselves.
 */
import { expect, test } from './support/fixtures'

/** OpenCode's presets before the parity work: none may go missing or be renamed (PRV-01 adds more). */
const PRESET_LABELS = [
  'Anthropic', 'OpenAI', 'OpenAI EU', 'OpenAI US', 'Google AI Studio', 'OpenRouter', 'Azure OpenAI', 'Amazon Bedrock',
  'Groq', 'Mistral', 'DeepSeek', 'xAI (Grok)', 'Cerebras', 'z.ai (GLM)', 'Hugging Face', 'Minimax Global', 'Minimax CN',
  'Kimi (Coding)', 'Moonshot AI', 'Moonshot AI (CN)', 'Vercel AI Gateway', 'Cloudflare AI Gateway', 'Manifest', 'OpenCode Go', 'Custom',
]

/** Kept presets whose models come from the Pi catalog, with a model the pickers must offer. */
const PRESETS_WITH_MODEL_PICKERS = ['Groq', 'Minimax Global', 'Cerebras', 'Hugging Face', 'Azure OpenAI', 'OpenAI EU', 'OpenAI US', 'Minimax CN', 'Kimi (Coding)', 'Moonshot AI (CN)', 'Cloudflare AI Gateway']

test('the API key screen keeps every provider and lists the models of the kept ones (PRV-05)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()

  let current = 'Anthropic'
  await window.getByRole('button', { name: current, exact: true }).click()
  await expect(window.getByRole('menuitem').first()).toBeVisible()
  const offered = await window.getByRole('menuitem').allInnerTexts()
  expect(PRESET_LABELS.filter(label => !offered.map(text => text.trim()).includes(label))).toEqual([])
  await window.keyboard.press('Escape')

  for (const label of PRESETS_WITH_MODEL_PICKERS) {
    await window.getByRole('button', { name: current, exact: true }).click()
    await window.getByRole('menuitem', { name: label, exact: true }).click()
    current = label
    await expect(window.getByRole('button', { name: label, exact: true })).toBeVisible()
    // Best / Balanced / Fast pickers, each with a model chosen, instead of a model id field
    for (const tier of ['most capable', 'good for everyday use', 'summarization & utility']) {
      const picker = window.getByText(tier, { exact: false }).locator('xpath=ancestor::div[1]').getByRole('button')
      await expect(picker, `${label}: ${tier}`).toBeVisible({ timeout: 15_000 })
      await expect(picker, `${label}: ${tier}`).not.toHaveText('Select model...')
    }
    await expect(window.locator('#connection-default-model')).toHaveCount(0)
  }

  expect(pageErrors).toEqual([])
})
