/**
 * A sign-in service for the tests of the agent Runtime: the same development sign-in that platform-api uses, a real OpenID Connect provider
 * with made-up people and without a password. The folders of the agent plan may import `infra/dev` in their tests, and not the packages
 * behind it (ADR 0033).
 */
export { startFakeOidcServer as startFakeSignIn, type FakeOidcServer as FakeSignIn } from '../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
