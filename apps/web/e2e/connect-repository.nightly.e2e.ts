/**
 * WEB-04's connect journey against real GitHub (WEB-11's nightly run, `NEXGILE_E2E_NIGHTLY=1`, `cloud:dev --github=app`):
 * the test App installed on the test repository (`NEXGILE_E2E_GITHUB_REPO`), a workspace made from it, its repository
 * trusted, and the workspace page reaching the repository's project.
 *
 * The journey ends on the workspace page and its runner connection, which WEB-05 M1 adds, so it lands here as
 * `test.fixme('needs WEB-05 M1')` (WEB-04's last criterion); WEB-05 M1 writes its steps and turns it on. On the fake
 * GitHub the same journey is `connect-repository.e2e.ts`.
 */
import { test } from './support/fixtures.ts'

test.describe('connect a repository on real GitHub', () => {
  test.skip(process.env.NEXGILE_E2E_NIGHTLY !== '1', 'runs only in the nightly job (the test GitHub App and NEXGILE_E2E_GITHUB_REPO)')

  test('install on the test repository, create a workspace, trust it and reach the project page @nightly', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })
})
