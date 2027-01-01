/**
 * The real platform-api (`main()`), for test/repository-rights-kills.integration.ts, with one change: the made-up Git servers stand in the test, so each question to
 * one of them goes there (NEXGILE_TEST_HOSTS=<url>). NEXGILE_TEST_NAME says who asks, and the test kills the one that does.
 */
import { main } from '../../src/main.ts'
import { RepositoryRights } from '../../src/modules/repository-rights/service.ts'

const { NEXGILE_TEST_HOSTS: hosts, NEXGILE_TEST_NAME: name } = process.env
if (!hosts || !name) throw new Error('NEXGILE_TEST_HOSTS and NEXGILE_TEST_NAME say where the Git servers are, and who asks')

const fetchRules = {
  resolve: async () => ['93.184.216.34'],
  fetch: async (url: string, init: RequestInit) =>
    fetch(hosts, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), 'x-test-url': encodeURIComponent(url), 'x-test-method': init.method ?? 'GET', 'x-test-name': name }, method: 'POST', body: init.body ?? '' }),
}
type Within = { deps: { tokens: { fetchRules?: unknown } } }
const { look } = RepositoryRights.prototype
RepositoryRights.prototype.look = function (...args) {
  ;(this as unknown as Within).deps.tokens.fetchRules = fetchRules
  return look.apply(this, args)
}

if (import.meta.main) await main()
