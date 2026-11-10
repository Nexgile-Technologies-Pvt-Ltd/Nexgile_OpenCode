// Copied from the Nexgile Coding Agent (packages/types/src/screen-fix-rule.ts at f23a485) for the built-in modes (BRW-15); keep the text in step with it.
/**
 * Fix what a screenshot shows, then look again: every defect a screenshot
 * shows is fixed by the agent that saw it, and checked on a new screenshot of
 * that screen, taken after the fix, before the agent finishes. The person asked
 * for it in so many words: "any issues raised from screenshots should be fixed
 * automatically and go for re-verification", every defect the picture shows,
 * not only one on the part of the screen the task changed.
 *
 * What counts as a defect is what `SCREENSHOT_RULE` asks the agent to look
 * for (text cut off, a covered control, an image that does not show, a page
 * wider than its window), and text too faint to read: what a person would
 * call broken. A look that is a matter of taste, or that the task or spec asks
 * for (a grey the description names), is no defect.
 *
 * Bounded: at most `SCREEN_FIX_ROUNDS` rounds of fix and look again per
 * screen, and what is still wrong after them is named, never hidden. The
 * check before the agent finishes (`findUncheckedScreens`) holds it to the
 * "look again": a page's file changed after its last screenshot sends the
 * agent back to take a new one.
 *
 * Used where an agent that may change the app checks a screen: Code mode's
 * browser check (`browser-check.ts`) and a thread that changed a page
 * (`screenshotRule`). Greenfield's Tester may not change the app; it fails
 * the issue for each defect instead, and the issue's next try is fixed and
 * tested again (`testerScreenshots`).
 */

/** How many times one screen is fixed and looked at again before what is left is named. */
export const SCREEN_FIX_ROUNDS = 3

/** The defects a screenshot shows, as every rule that asks for them to be fixed names them. */
export const SCREEN_DEFECTS =
	"text cut off, a control covered by something, an image that does not show, a page wider than its window, text too faint to read"

export const SCREEN_FIX_RULE = `Every defect a screenshot shows is yours to fix, whoever wrote that part of the page and whatever your task was: ${SCREEN_DEFECTS}. A look that is a matter of taste, or that your task or spec asks for, is no defect. After each fix, take a new viewport screenshot of that screen at the same size and look at all of it again, and repeat until it shows no defect, at most ${SCREEN_FIX_ROUNDS} rounds per screen. Never finish on a screenshot taken before your last change to a file that screen shows. Name each defect you fixed, and each one still there after ${SCREEN_FIX_ROUNDS} rounds with why.`

/**
 * Said under each screenshot of the app an agent that may change it takes
 * (`BrowserTool`), where the model acts on it: live, DeepSeek Flash saw the
 * /layout page's cut-off heading and the box over its Save button with
 * `SCREEN_FIX_RULE` in its system prompt, and went on to offer a review
 * instead of fixing them.
 */
export const SCREEN_LOOK_NOTE = `Look at all of this screenshot before your next step. Each defect it shows (${SCREEN_DEFECTS}) is yours to fix now, even on a part of the page your task did not touch, unless your task or spec asks for what it shows: fix it, take a new viewport screenshot of this screen at the same size and look again, at most ${SCREEN_FIX_ROUNDS} rounds. Never finish, or offer a next step, while it shows a defect you have not fixed or named.`
