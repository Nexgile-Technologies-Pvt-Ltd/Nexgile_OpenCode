// Copied from the Nexgile Coding Agent (packages/types/src/browser-mock-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * The Tester's line on an error, empty or offline state (BT-14, #954), and
 * the one a chat without the request-mocking tools gets in its place (#1009).
 *
 * The Tester mocks such a state with `browser_route` or
 * `browser_network_state_set` (`MOCK_STATE_LINE`, under JOURNEYS in
 * `tester-prompt.ts`). A project thread, and a sub-agent a thread started, is
 * never offered those tools (Decision #954: "a mock could hide a real
 * failure"), whatever its mode. A thread in Tester mode kept the line all the
 * same, and on a live run it did what the line asked with the tool it had:
 * it put answers of its own in place of the page's `fetch` with
 * `browser_evaluate` and reported the 500, empty and offline states as
 * matching. `NO_MOCK_STATE_LINE` is that chat's line instead: it checks a
 * state only as the real app shows it, never makes the page show what the app
 * did not send, and reports a state it could not see as not verified.
 *
 * `withoutBrowserMocking` makes the swap. The system prompt applies it to the
 * mode's instructions for a thread and a thread's sub-agent only
 * (`SystemPromptSettings.inProjectThread`), so every other prompt, and every
 * committed snapshot of one, is unchanged.
 */

/** Under JOURNEYS in the Tester modes' prompt, wrapped as that prompt is. */
export const MOCK_STATE_LINE = `- An error, empty or offline state the requirement describes: answer
  its request yourself with browser_route (a status, a body) or go
  offline with browser_network_state_set, check the screen, then undo
  it (browser_unroute, online) and say in your report what you mocked.
  The saved journey does the same in its own code (page.route,
  context.setOffline), so its rerun shows that state.`

/** The same place, for a chat that is never offered the mocking tools. */
export const NO_MOCK_STATE_LINE = `- An error, empty or offline state the requirement describes: this
  chat has no tools to mock a request (a project thread, or a
  sub-agent of one, checks the app as it really answers). Check such a
  state only where the real app shows it. Never make the page show
  what the app did not send, such as an answer of your own put in
  place of fetch with browser_evaluate: no result and no page-health
  line can tell it from the app's own. A behaviour you could not see
  this way is NOT VERIFIED, and your report says why.`

/** `instructions` with the mocking line swapped for `NO_MOCK_STATE_LINE`; unchanged when it has none. */
export function withoutBrowserMocking(instructions: string): string {
	return instructions.includes(MOCK_STATE_LINE)
		? instructions.replace(MOCK_STATE_LINE, () => NO_MOCK_STATE_LINE)
		: instructions
}
