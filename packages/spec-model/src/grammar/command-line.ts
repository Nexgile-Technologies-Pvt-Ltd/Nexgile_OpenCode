/**
 * A value written where a command line goes (a spec design's `Install:` or
 * `Test:`, a task's `_Verify:_`, a batch task's validation command) that
 * holds words instead of a command. Run as it is, the shell reports its first
 * word as a missing program (`'none' is not recognized as an internal or
 * external command`), and the step fails for a reason that has nothing to do
 * with the code.
 */

/** A first word that says there is no command: `none`, `n/a`, `nothing to install`, `no build step`, `not needed`, `skip`. */
const NO_COMMAND_WORD = /^(?:none|n\/?a|nil|null|nothing|no|not|skip(?:ped)?|tbd|todo)(?=$|[^\w/])/i
/** Marks around a whole value: emphasis, a code span, quotes, brackets, a full stop. */
const WRAPPING_BEFORE = /^[\s*_`'"([]+/
const WRAPPING_BEHIND = /(?<![\s*_`'")\].])[\s*_`'")\].]+$/
/** Only dashes: `-`, `--`, `—`. */
const DASHES = /^[-–—]+$/
/** A whole value in one code span: `` `npm ci` ``. */
const CODE_SPAN = /^`([^`]+)`$/
/** Quoted text, which may hold anything a program is given. */
const QUOTED = /"[^"]*"|'[^']*'/g
/** What a sentence has and a command line does not, outside quotes: a long dash, or a code span inside the text. */
const PROSE = /[–—`]/
/**
 * A sentence's other marks, outside quotes, when it has no dash or code span:
 * a full stop after its last word (`npm run dev.` runs the script `dev.`), the
 * word "the" on its own, or a capitalised verb that tells a person what to do
 * ("Start the API server and then the web app in two terminals." passed as a
 * `Dev:` line, and the design was approved with it: #787, GF-SPEC-010). A
 * program is not named "Start" or "Run"; PowerShell's `Start-Process` has its
 * hyphen, and a lone `.` (`npx serve .`) has a space before it.
 */
const SENTENCE = [
	/[\p{L}\d]\.$/u,
	/(?:^|\s)the(?=\s|$)/i,
	/^(?:Run|Start|Use|Open|Launch|Execute|Type|Enter|Call|Go|Navigate|Install|Build|Serve|Then|First|Just|Simply)\s/,
	/^\p{Lu}\p{Ll}+\s+(?:the|a|an|both|each|every|all|two|three|your|our|this|these|it|them)\s/u,
]

/**
 * True when `value` says there is no command to run: empty, `none`, `n/a`,
 * `-`, or a phrase such as `not needed`, `no build step` or `none — no
 * dependencies or build step`, the explanation after the word included.
 */
export function namesNoCommand(value: string | undefined): boolean {
	const text = (value ?? "").replace(WRAPPING_BEFORE, "").replace(WRAPPING_BEHIND, "")
	return !text || DASHES.test(text) || NO_COMMAND_WORD.test(text)
}

/**
 * Why `value` cannot be run as a command line: `"none"` when it says there is
 * no command (`namesNoCommand`), `"prose"` when it reads as a sentence or a
 * note (`npm ci — installs the dependencies`, ``Run `npm test` ``, `Start the
 * API server and then the web app.`). Undefined when it reads as a command line.
 */
export function notACommand(value: string | undefined): "none" | "prose" | undefined {
	if (namesNoCommand(value)) return "none"
	const text = value!.trim().replace(CODE_SPAN, "$1").replace(QUOTED, "")
	return PROSE.test(text) || SENTENCE.some((mark) => mark.test(text)) ? "prose" : undefined
}
