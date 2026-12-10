import { test as base, expect } from '@playwright/test'
import { createProfile, launchApp, type AppProfile, type LaunchOptions, type RunningApp } from './app'

interface Fixtures {
  /**
   * `test.use({ profileOutsideTemp: true })`: the profile's home lies outside the folders the app
   * counts as temp folders, as a real home does (`ProfileOptions.outsideTemp`). Tests of the folder
   * confinement prompts (CW-41) need it: in a temp folder the whole home is "connected".
   */
  profileOutsideTemp: boolean
  /** An isolated user profile for this test (shared by every launch in the test). */
  profile: AppProfile
  /** Launches the app on `profile`. Call again after `app.close()` to test a restart. */
  launch: (options?: LaunchOptions) => Promise<RunningApp>
}

export const test = base.extend<Fixtures>({
  profileOutsideTemp: [false, { option: true }],

  profile: async ({ profileOutsideTemp }, use) => {
    const profile = createProfile({ outsideTemp: profileOutsideTemp })
    await use(profile)
    profile.dispose()
  },

  launch: async ({ profile }, use, testInfo) => {
    const launched: RunningApp[] = []
    await use(async (options?: LaunchOptions) => {
      const running = await launchApp(profile, options)
      launched.push(running)
      return running
    })

    const failed = testInfo.status !== testInfo.expectedStatus
    for (const [index, running] of launched.entries()) {
      if (failed) {
        const screenshot = await running.window.screenshot().catch(() => null)
        if (screenshot) await testInfo.attach(`window-${index + 1}.png`, { body: screenshot, contentType: 'image/png' })
        await testInfo.attach(`main-process-${index + 1}.log`, { body: running.mainLog.join(''), contentType: 'text/plain' })
      }
      await running.app.close().catch(() => {})
    }
  },
})

export { expect }
