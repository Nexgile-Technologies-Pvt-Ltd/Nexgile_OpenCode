// Copied from the Nexgile Coding Agent (packages/types/src/accessibility-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * The accessibility rule (BT-13, #953): when a place that judges screens runs
 * `browser_check_accessibility` (BT-12, #952), and when what it finds fails a
 * test. One wording, used where a screen is tested: the Tester modes
 * (`tester-prompt.ts`, under JOURNEYS) and Greenfield's Tester
 * (`testerMessage`). A thread that changed a page (`screenshotRule`) and Code
 * mode (`browser-check.ts`) are told what it means for them, with the same
 * test of when accessibility is asked for (`ACCESSIBILITY_ASKED`).
 *
 * The decision on #953 (under Aryan's standing delegation of the
 * browser-testing choices): findings are listed, never failed, by default.
 * They fail a test only when the requirement, the spec or the task asks for
 * accessibility; then each serious or critical violation on a screen under
 * test fails that requirement, and moderate and minor ones are listed (said
 * in so many words since #1004: told only what fails, the Tester failed a
 * minor finding that names a WCAG criterion under "meets WCAG 2.2 AA"). It runs
 * as the screen first shows (#1016): run after a submit that replaced a form, it
 * found nothing of the form's missing label. Most
 * apps have some axe findings, and failing every test on them would turn a
 * working app red and have the agent "fix" what nobody asked for. It says
 * nothing of changing the app: a Tester may not change it at all, and a
 * thread is told once for every finding (`screenshotRule`).
 */

/** What makes a requirement, a spec or a task ask for accessibility. */
export const ACCESSIBILITY_ASKED = "it names WCAG, a WCAG level such as level AA, a screen reader or keyboard use"

/**
 * A level, AA or AAA in capitals, read as WCAG's only beside "level",
 * "conformance" or "compliance" (#985, BRW-A11YRULE-006): "level AA",
 * "AA conformance", "AAA-compliant". Alone it is often something else ("AA
 * and AAA batteries"); with WCAG it is caught by WCAG.
 */
const WCAG_LEVEL =
	/\b(?:[Ll]evel|[Cc]onformance|[Cc]ompliance)\s+(?:of\s+)?A{2,3}\b|\bA{2,3}[\s-]+(?:[Ll]evel|[Cc]onforman(?:ce|t)|[Cc]ompli(?:ance|ant))\b/

/**
 * Whether a text names what `ACCESSIBILITY_ASKED` names: WCAG, a level (AA or
 * AAA, in capitals, beside "level", "conformance" or "compliance"), a screen
 * reader or a keyboard. A thread asks it of the
 * person's own words and the project instructions (#953): a text that names
 * none of them does not ask, so the thread is never left to judge a
 * coordinator that added an axe-core check to a heading change. The word
 * "accessibility" or a path such as `/a11y` alone is no ask: a heading the
 * person wants changed can say it. A text that names one may still not ask
 * ("a keyboard shortcut"): that is left to the thread.
 */
export function namesAccessibility(text: string): boolean {
	return (
		/\bWCAG\b/i.test(text) ||
		WCAG_LEVEL.test(text) ||
		/\bscreen[\s-]?readers?\b/i.test(text) ||
		/\bkeyboards?\b/i.test(text)
	)
}

export const ACCESSIBILITY_RULE = `On each screen you test, run browser_check_accessibility once, at the desktop size, as the screen first shows and before your steps change it: not after each step, and never again on a phone, even when you test the screen on a phone too. List what it finds, and never load axe-core in a journey you save: the check is this tool's alone. When the requirement, spec or task asks for accessibility (${ACCESSIBILITY_ASKED}), each serious or critical violation on that screen fails that requirement, with the rule ID and element as evidence, and a moderate or minor one is only listed, even when it names a WCAG criterion; otherwise nothing it finds fails the test.`
