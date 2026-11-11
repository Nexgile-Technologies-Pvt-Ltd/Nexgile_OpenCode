// Copied from the Nexgile Coding Agent (packages/types/src/second-look-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * The second look (BT-15, #956): once a rerun passes, the model that ran it
 * looks at the final screenshot of each passing journey, as the person will.
 * A journey's checks read only text and elements, so a journey passes while
 * its last screen has text cut off, a panel over a button or an empty area;
 * the person saw those pictures, the model only their file names.
 * `run_journeys` hands the pictures to a testing mode's model when it sees
 * images (`rerunPictures`); one that cannot is told they were not shown.
 *
 * What a person would notice is listed, never failed by itself: a problem
 * the requirement itself describes is already a failure under BT-8's rule
 * (`SCREENSHOT_RULE`). Where the list goes is each place's own: the Tester
 * modes' `## Worth a look` section, Greenfield's `looks`.
 *
 * One wording: the Tester modes (`tester-prompt.ts`, under RERUNNING) and
 * Greenfield's Tester (`testerMessage`).
 */
export const SECOND_LOOK_RULE =
	"When run_journeys's result shows you pictures (the final screenshot of each passing journey), look at each one, all of it, before you report, and list what a person would notice is wrong: text cut off, one thing over another, an empty area where content should be, text too faint to read, an image that does not show. A screen that looks right gets no entry. A journey's checks read only text and elements, so it can pass with any of these on its screen."
