import { expect, type Locator } from '@playwright/test'

/** For what a card in a chat asks for: it asks only while it is in sight, and the chat scrolls on when an agent reports. So whoever waits looks at it. */
export async function becomes(at: Locator, attribute: string, value: string, timeout: number): Promise<void> {
  await expect(async () => {
    await at.scrollIntoViewIfNeeded({ timeout: 5_000 })
    await expect(at).toHaveAttribute(attribute, value, { timeout: 5_000 })
  }).toPass({ timeout, intervals: [0] })
}
