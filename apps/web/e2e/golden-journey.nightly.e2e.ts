/**
 * WEB-05 step 8's nightly variant: the golden journey against github.com (WEB-11's nightly run, `NEXGILE_E2E_NIGHTLY=1`,
 * `cloud:dev --github=app --llm=real`), with the test App on the test repository (`NEXGILE_E2E_GITHUB_REPO`) and a real
 * model (`NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`).
 *
 * The journey, once it can run:
 * 1. A new person and organisation, the test App installed for the organisation on the test repository, a workspace
 *    made from it and its repository trusted (as `connect-repository.nightly.e2e.ts`), a connection to the real model.
 * 2. The task in words in the project chat. Up to 20 minutes: the thread's card shows Finished and its pull request card
 *    (`[data-chat-kind="pr-card"]`, `data-pr-state="open"`).
 * 3. The GitHub API, signed in as the test App for the repository (as `scripts/nightly-cleanup.ts` does, the token never
 *    printed): `GET /repos/<repo>/pulls?head=<owner>:<thread branch>&state=open` answers one pull request, and
 *    `GET /repos/<repo>/pulls/<n>/files` lists the edited file.
 * 4. Review PR (`[data-pr-action="review_pr"]`): `context.waitForEvent('page')` gives a tab on
 *    `https://github.com/<repo>/pull/<n>` whose `window.opener` is null.
 * 5. Resolve: the thread shows Resolved. It does not merge (the next night needs the failing test on the default
 *    branch); the nightly cleanup closes the pull request and deletes the branch.
 *
 * The second test is the criterion "a thread whose pull request is merged while the workspace is stopped shows the
 * merged state after the wake without opening the project first" (RUN-08 steps 4 and 7), on a throwaway base branch of
 * the test repository, never its default branch.
 *
 * Both wait for what only the repository owner can give: the nightly job's secrets (WEB-11, `waiting-on-owner`), and,
 * as for `connect-repository.nightly.e2e.ts`, a GitHub account signed in on github.com that authorizes the App's install
 * for the test organisation (PLT-05 step 4 proves ownership with that OAuth code). Until then each is `test.fixme`.
 * The same journey runs on the fake GitHub: with the scripted model in CI (`golden-journey.e2e.ts`) and with a real
 * model in its `@nightly` test.
 */
import { test } from './support/fixtures.ts'

const WAITS_FOR = 'needs the nightly secrets (WEB-11) and a GitHub account signed in on github.com to authorize the test App’s install for the test organisation; both are the repository owner’s'

test.describe('the golden journey on github.com', () => {
  test.skip(process.env.NEXGILE_E2E_NIGHTLY !== '1', 'runs only in the nightly job (the test GitHub App, NEXGILE_E2E_GITHUB_REPO and a real model)')

  test('the task in words: its pull request opens on github.com with the edited file, Review PR opens it, and the thread is resolved @nightly', async () => {
    test.fixme(true, WAITS_FOR)
  })

  test('a pull request merged while the workspace is stopped shows merged after the wake, without opening the project @nightly', async () => {
    test.fixme(true, WAITS_FOR)
  })
})
