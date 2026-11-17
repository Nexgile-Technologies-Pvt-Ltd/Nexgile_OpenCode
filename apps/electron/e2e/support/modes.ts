/**
 * Choosing and reading a chat's mode. The composer has no mode button: a mode is chosen with `/`
 * (the menu's "Modes" section, one `/slug` row per listed mode), and the composer form carries the
 * chat's mode as `data-composer-mode`. Settings → Modes lists mode files with problems.
 */
import { expect, type Locator, type Page } from '@playwright/test'

/** The open chat's composer form; `data-composer-mode` is the chat's mode slug. */
export function composerForm(window: Page): Locator {
  return window.locator('form[data-composer-mode]:visible').first()
}

/** The `/` menu (open while a `/name` is being typed in the composer). */
export function slashMenu(window: Page): Locator {
  return window.getByRole('listbox', { name: 'Slash commands' })
}

/** A mode's row in the `/` menu's "Modes" section. */
export function slashModeRow(window: Page, slug: string): Locator {
  return slashMenu(window).locator(`[data-slash-command="mode:${slug}"]`)
}

/** Open the `/` menu with `typed` (default: a bare `/`) in an empty composer. */
export async function openSlashMenu(window: Page, typed = '/'): Promise<void> {
  await composerForm(window).locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(typed)
  await expect(slashMenu(window)).toBeVisible()
}

/** Choose the chat's mode by its slug: type `/slug` and pick the mode's row. No-op when already in it. */
export async function pickMode(window: Page, slug: string): Promise<void> {
  const form = composerForm(window)
  if ((await form.getAttribute('data-composer-mode')) === slug) return
  await openSlashMenu(window, `/${slug}`)
  await slashModeRow(window, slug).click()
  await expect(form).toHaveAttribute('data-composer-mode', slug)
}
