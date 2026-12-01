/**
 * WEB-04's connect journey against real GitHub (WEB-11's nightly run, `NEXGILE_E2E_NIGHTLY=1`, `cloud:dev --github=app`):
 * the test App installed on the test repository (`NEXGILE_E2E_GITHUB_REPO`), a workspace made from it, its repository
 * trusted, and the workspace page reaching the repository's project.
 *
 * The workspace page it ends on is WEB-05 M1's. What it still waits for is the install itself: on github.com the
 * App asks the person to authorize it during installation (PLT-05 step 4 proves ownership with that OAuth code), so
 * the browser needs a GitHub account signed in on github.com that can install the App on the test repository, and
 * the nightly job's secrets (WEB-11) have none. Until the repository owner provides one it stays `test.fixme`. On
 * the fake GitHub the same journey is `connect-repository.e2e.ts` (WEB-05 M1 turned it on).
 */
import { test } from './support/fixtures.ts'

test.describe('connect a repository on real GitHub', () => {
  test.skip(process.env.NEXGILE_E2E_NIGHTLY !== '1', 'runs only in the nightly job (the test GitHub App and NEXGILE_E2E_GITHUB_REPO)')

  test('install on the test repository, create a workspace, trust it and reach the project page @nightly', async () => {
    test.fixme(true, 'needs a GitHub account signed in on github.com to authorize the test App’s install (not in the nightly secrets)')
  })
})
