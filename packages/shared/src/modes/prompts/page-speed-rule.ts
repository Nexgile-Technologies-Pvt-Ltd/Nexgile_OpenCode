// Copied from the Nexgile Coding Agent (packages/types/src/page-speed-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * The page-speed rule (BT-17, #959): what the "Page speed" sentence at the end
 * of a page-health line says (BT-1's line, `PageSpeedTally` in
 * `src/shared/browserPageHealth.ts`), and when it fails a behaviour.
 *
 * - `PAGE_SPEED_SENTENCE` says what the sentence is, for every place that
 *   reads a page-health line: the Tester modes, Greenfield's Tester, a thread
 *   and Code mode's browser check. It gives the "good" limits, so a line with
 *   no speed sentence tells a tester each metric was within them.
 * - `PAGE_SPEED_RULE` is the testers' rule (the Tester modes and Greenfield's
 *   Tester): a speed is listed, and fails only a behaviour the requirement
 *   states a speed for, LCP for when a screen shows and INP for how fast it
 *   responds, beside what a journey times itself. Like the page-health rule,
 *   it says nothing of changing the app: a Tester may not change it at all.
 *
 * The numbers are this machine's browser, never a real device or network, and
 * a `run_journeys` rerun measures none (its generated config cannot add a
 * script to the page).
 *
 * LCP is final only once a page stops adding content: in VS Code, a thread
 * read `/slow`'s line two seconds after opening it, before its hero text came
 * at 4.5 s, and called the page fast. So a stated speed is read after a wait
 * (`PAGE_SPEED_WAIT`), and `browser_close` names what came after the last
 * line.
 *
 * A good LCP is never named, so a line without one says it was 2.5 s or less:
 * enough for a stated time of 2.5 s or more, never for "within 2 seconds"
 * (`PAGE_SPEED_UNNAMED`).
 */
export const PAGE_SPEED_SENTENCE =
	'A page-health line may end with "Page speed of <page>": its LCP (when its main content showed), CLS (how far its layout jumped) or INP (how long it took to answer a click or key), named only when one is not good (LCP over 2.5 s, CLS over 0.1, INP over 200 ms) and measured in this browser, not a real device or network; run_journeys reruns measure none. LCP grows while a page still adds content, so a line read soon after a page opens says nothing of what shows later; browser_close names a speed measured after the last line.'

/** How a speed a requirement, spec or "Done when" line states is read: after the page has had time to show what comes late. */
export const PAGE_SPEED_WAIT =
	"open the page and wait on it with browser_wait_for for 5 seconds, or twice the stated time when that is longer, then read its line"

/** What a line that names no LCP settles: a good LCP is never named, so it says only "2.5 s or less". */
export const PAGE_SPEED_UNNAMED =
	"A line that names no LCP says only that it was 2.5 s or less: that meets a stated time of 2.5 s or more, and a shorter one needs a timing of its own, such as a journey that times the screen showing, never the line alone."

export const PAGE_SPEED_RULE = `${PAGE_SPEED_SENTENCE} A speed fails a behaviour only when your requirement or task states a speed for it ("shows within 2 seconds"): to check one, ${PAGE_SPEED_WAIT}. LCP is the evidence for when a screen shows and INP for how fast it responds, beside what a journey times itself, and a value over the stated time fails it, with that value. Otherwise it is listed, never failed. ${PAGE_SPEED_UNNAMED}`
