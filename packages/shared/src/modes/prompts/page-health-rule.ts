// Copied from the Nexgile Coding Agent (packages/types/src/page-health-rule.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * The page-health rule (BT-3, #942): when an error a browser result's or a
 * rerun journey's "Page health" line names (BT-1, BT-2) fails the behaviour a
 * screen serves. One wording, used where a screen is judged: the Tester
 * modes (`tester-prompt.ts`, under JOURNEYS), Greenfield's Tester
 * (`testerMessage`) and a thread that changed a page (`screenshotRule`).
 *
 * The app's own address is wider than the page's origin: a page on one local
 * port often calls its API on another (Vite on 5173, the API on 8080), and a
 * 500 from that API is the app's bug. Only the requirement or task can expect
 * an error: a page that says it is broken on purpose (the fixture's `/broken`)
 * still fails, since what the app says about itself is what is under test
 * (DeepSeek Flash passed `/broken` on that page's own words before this). What
 * the tester did itself, a mock it set or the offline state it chose (#954),
 * is never the app's fault: the line marks such a request `(mocked)` or
 * `(offline)` after its outcome, as agreed with #954
 * (`GET /api/items 500 (mocked)`).
 *
 * It says nothing of changing the app (#939's one set of rules): the Testers
 * may not change it at all (their HARD RULES, and Greenfield's "Do not change
 * the project's files"), and a thread's report rules say it once for every
 * finding (`screenshotRule`).
 */
export const PAGE_HEALTH_RULE =
	"Every browser result ends with a \"Page health\" line, and so does each journey run_journeys reruns. On a screen under test, an uncaught page error, or a failed request to the app's own address (a status of 400 or more, or no answer), that the line names fails the behaviour you check on that screen, even when what you check still shows and works, unless your requirement or task names that error (an error page, a 404 or a refused request it asks for); one that names only what the screen shows never does, nor does what the app's own code, comments, pages or addresses say about their errors. Name each problem: a request as the line names it, a page error by its message (browser_console_messages shows it). The app's own address is the page's (the line names its requests by path), any localhost, 127.0.0.1 or [::1] address on any port, and the project's environments. A console error that is not an uncaught error, a failed request to another site, a request the site rules blocked, and one your own mock answered or that failed while you were offline (the line marks those (mocked) or (offline)) are listed, never failed."
