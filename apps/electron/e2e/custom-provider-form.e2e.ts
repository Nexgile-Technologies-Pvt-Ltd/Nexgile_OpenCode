/**
 * The Custom provider form: a custom endpoint serves its own models, so its Default Model
 * field starts empty (no Claude ids guessed from another provider), says it is required,
 * and gives an example that fits the chosen protocol.
 */
import { expect, test } from './support/fixtures'
import { chooseApiProvider, PROVIDER_FORM_TITLE } from './support/setup'

test('Custom provider: Default Model starts empty, is required, and its example follows the protocol', async ({ launch }) => {
  const { window } = await launch()
  await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
  await chooseApiProvider(window, 'Custom')

  const model = window.locator('#connection-default-model')
  await expect(model).toHaveValue('')
  await expect(window.locator('label[for="connection-default-model"]')).toContainText('required')
  await expect(model).toHaveAttribute('placeholder', /llama|qwen/)

  // Typing a URL does not fill in another provider's models either
  await window.locator('#base-url').fill('http://127.0.0.1:9/v1')
  await expect(model).toHaveValue('')

  await window.getByRole('button', { name: 'Anthropic Compatible' }).click()
  await expect(model).toHaveAttribute('placeholder', /claude/)
  await expect(model).toHaveValue('')

  // Finishing without a model says what is missing
  await window.locator('#api-key').fill('sk-e2e-test-key')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Default model is required for custom endpoints.')).toBeVisible()
})
