// Copied from the Nexgile Coding Agent (packages/types/src/screenshot-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * When to take a screenshot of a screen, and what to look at in it (BT-8,
 * #948). The agent acts on the accessibility tree, where text that is cut
 * off, a panel over a button or an image that never loads all read fine, so a
 * screen's look is checked on a picture: one viewport screenshot of each
 * screen at each size it is checked at, looked at when the model sees images.
 * Acting stays on `browser_snapshot`'s refs, which survive a layout change.
 *
 * All of the picture, not only what the check is about: a thread asked to
 * change /responsive's heading looked at the heading in both pictures and
 * never named the order table its phone picture cut off at the edge, so the
 * rule says to look at all of it and names a page wider than the screen.
 *
 * One wording, used everywhere a screen is judged: the Tester modes
 * (`tester-prompt.ts`, under JOURNEYS), Greenfield's Tester
 * (`testerMessage`), a thread that changed a page (`screenshotRule`) and Code
 * mode's browser check (BT-7, `browser-check.ts`). Each place says which
 * screens and sizes it checks and what a problem found this way becomes.
 *
 * "Once it shows what you check" is the when: #964 (BT-21) measured whether a
 * picture in the middle of a thinking model's steps costs it its earlier
 * reasoning, and found no loss, so the screenshot is taken where the check is
 * made rather than gathered after all the steps. Should that change, it
 * changes here.
 *
 * A model that cannot see images gets the file's name and BT-9's sentence
 * (#949) instead of the picture; it still takes the screenshot, for the
 * person, and judges nothing on it.
 */
export const SCREENSHOT_RULE =
	"Take one viewport screenshot (browser_take_screenshot, not fullPage) of each screen you check, at each size you check it at, once it shows what you check. When its result shows you the picture, not only a file name, look at all of it, not only at what you check: text that should be visible and is cut off, a control that should be usable and is covered, an image that should show and does not, and a page wider than the screen (a table or a line cut off at its edge, a sideways scroll on a phone) all read fine in browser_snapshot, so only the picture shows them. Keep acting with browser_snapshot."
