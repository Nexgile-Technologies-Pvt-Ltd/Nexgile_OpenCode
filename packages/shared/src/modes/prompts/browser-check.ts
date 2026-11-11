// Adapted from the Nexgile Coding Agent (src/core/prompts/sections/browser-check.ts and
// packages/types/src/browser-check.ts at f23a485) for the built-in modes (BRW-15); keep the text
// in step with it.
/**
 * CHECK UI CHANGES IN THE BROWSER: after the agent changes a page the app shows, it opens that page
 * in the browser, reads its page-health line (BRW-06) and ends its completion with the pages it
 * checked and what it saw.
 *
 * Only for the built-in Code, Debug, Dev and UI Designer modes (`BROWSER_CHECK_MODES`), with
 * Settings > Browser > "Check UI changes in the browser" on and the browser tool offered to the
 * session ("Let the agent use a browser"). The Tester modes test in the browser by design and are
 * not here.
 *
 * Every page it changed gets the accessibility check once (`check-accessibility`, BRW-14), its
 * serious or critical findings named in the completion and never fixed unasked.
 *
 * A model that sees images looks at a screenshot of each changed page (`SCREENSHOT_RULE`) and fixes
 * what it shows (`SCREEN_FIX_RULE`); the check before the completion (`agent/screen-recheck.ts`)
 * sends it back once when a page's file changed after its last screenshot. A model that cannot see images is asked for no screenshot to
 * look at: it judges the page from the snapshot, and a screenshot it takes is saved for the person
 * only (`TEXT_ONLY_SCREENSHOT`, browser-tools).
 *
 * Pure: no Node imports, so it can be tested and rendered anywhere.
 */

import { PAGE_HEALTH_LABEL } from '../../protocol/browser-page-health.ts'
import { SCREEN_FIX_RULE } from './screen-fix-rule.ts'
import { SCREENSHOT_RULE } from './screenshot-rule.ts'

/** The built-in modes whose prompt tells them to open a page they changed in the browser. */
export const BROWSER_CHECK_MODES: readonly string[] = ['code', 'debug', 'dev', 'ui-designer']

/** What the section is built with, for a request whose prompt gets it (`browserCheckFor`). */
export interface BrowserCheckPromptSettings {
  /** The model sees images: it looks at a screenshot of each page. */
  seesImages: boolean
}

/** What decides whether a request's prompt gets the section. */
export interface BrowserCheckInputs {
  /** Settings > Browser > Check UI changes in the browser (`browserSettings.checkUiChanges`). On unless `false`. */
  setting: boolean | undefined
  /** The session is offered `browser_tool` ("Let the agent use a browser", and the profile's rule). */
  browserAvailable: boolean
  /** The session's mode (its slug). */
  mode: string | undefined
  /** The mode may use MCP sources and the browser (its `mcp` tool group). */
  modeUsesBrowser: boolean
  /** The mode is the person's own (a custom mode file), even under a built-in mode's slug. */
  customMode?: boolean
  seesImages: boolean
}

/** The settings the section is built with, or undefined when this request's prompt gets none. */
export function browserCheckFor(inputs: BrowserCheckInputs): BrowserCheckPromptSettings | undefined {
  if (inputs.setting === false || !inputs.browserAvailable) return undefined
  if (!inputs.mode || !BROWSER_CHECK_MODES.includes(inputs.mode) || !inputs.modeUsesBrowser) return undefined
  // A custom mode with the same slug is the person's own mode, not the built-in one
  if (inputs.customMode) return undefined
  return { seesImages: inputs.seesImages }
}

/** The heading the completion's list of checked pages starts with. */
export const CHECKED_PAGES_HEADING = 'Checked in the browser:'

export function getBrowserCheckSection(settings: BrowserCheckPromptSettings | undefined): string {
  if (!settings) return ''

  const steps = [
    '- Use a dev server that is already running: find the port the app listens on (in its dev script or the server code it runs) and check whether one answers there before you start anything, and never start a second copy. Else use the `local` environment of `.nexgile/browser.json`. Else start the project\'s own dev script with dev_server (or in a terminal), and stop it when you are done. Never stop a server you did not start.',
    `- Read the "${PAGE_HEALTH_LABEL}" line of each browser_tool result: the page's console errors, uncaught errors and failed requests.`,
    '- When that line names a poor page speed for a page you changed ("Page speed of <page>": its LCP, CLS or INP, measured in this browser, not a real device or network), say so in one sentence of your completion.',
    '- Run browser_tool `check-accessibility` once on each page you changed, at the desktop size (not again as a phone), and name its serious or critical findings in one sentence of your completion: they may be older than your change.',
    ...(settings.seesImages
      ? [
          `- Look at each page you changed at the desktop size, and as a phone too (browser_tool \`navigate <url> --device phone\`, then \`device desktop\`) when it has a phone layout. ${SCREENSHOT_RULE}`,
          `- ${SCREEN_FIX_RULE}`,
        ]
      : [
          '- Your model cannot see images: judge each page you changed from browser_tool `snapshot` (its text, controls and layout) and its page-health line. A `screenshot` you take is saved for the person, not shown to you, so never say what one shows.',
        ]),
    `- End your completion with a "${CHECKED_PAGES_HEADING}" list: each page you opened (its address, and the device when not the desktop) and what you saw on it. When you could not check, say why in one line instead.`,
  ]

  return `CHECK UI CHANGES IN THE BROWSER

After you change a file a page shows (markup, styles, a component, a template) and the app can run on this machine, open each page you changed with browser_tool before you finish:
${steps.join('\n')}

${settings.seesImages ? 'A defect a screenshot shows is always yours to fix and look at again, as above, even on a part of the page your task did not touch: it is the one exception to what follows. ' : ''}Never hold up the task for this check, and never change what the task did not ask for to clear an error, a slow page or an accessibility finding you found: report it. A change no page shows needs no browser check.`
}
