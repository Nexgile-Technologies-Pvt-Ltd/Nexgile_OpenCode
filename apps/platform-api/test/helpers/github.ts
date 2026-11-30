/**
 * GitHub App settings for tests (PLT-05): from OPS-01's fake GitHub (`startFakeGitHub`, the only fake GitHub;
 * github-fakes.test.ts checks that no test starts another), or an App whose GitHub does not answer (tests that only
 * need the routes to be configured).
 */
import { generateKeyPairSync } from 'node:crypto'
import type { GitHubConfig } from '../../src/config.ts'
import type { FakeGitHub } from '../../../../infra/dev/fake-github/server.ts'

export function githubConfigOf(fake: FakeGitHub, opts: { previousSecret?: string | null } = {}): GitHubConfig {
  return {
    apiUrl: fake.apiUrl,
    webUrl: fake.webUrl,
    app: {
      id: fake.appId,
      slug: fake.appSlug,
      clientId: fake.clientId,
      clientSecret: fake.clientSecret,
      privateKeyPem: fake.privateKeyPem,
      webhookSecret: fake.webhookSecret,
      webhookSecretPrevious: opts.previousSecret ?? null,
    },
  }
}

/** The GITHUB_* environment of a spawned platform-api process, pointing at the fake (the key goes inline). */
export function githubEnvOf(fake: FakeGitHub): Record<string, string> {
  return {
    GITHUB_API_URL: fake.apiUrl,
    GITHUB_WEB_URL: fake.webUrl,
    GITHUB_APP_ID: fake.appId,
    GITHUB_APP_SLUG: fake.appSlug,
    GITHUB_APP_CLIENT_ID: fake.clientId,
    GITHUB_APP_CLIENT_SECRET: fake.clientSecret,
    GITHUB_APP_PRIVATE_KEY: fake.privateKeyPem,
    GITHUB_APP_WEBHOOK_SECRET: fake.webhookSecret,
  }
}

let deadKey: string | null = null

/** An App whose GitHub (127.0.0.1:9, the discard port) refuses every connection. */
export function unreachableGitHubConfig(): GitHubConfig {
  deadKey ??= generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  return {
    apiUrl: 'http://127.0.0.1:9',
    webUrl: 'http://127.0.0.1:9',
    app: {
      id: '100001',
      slug: 'nexgile-dev',
      clientId: 'Iv1.nexgiledev0001',
      clientSecret: 'unreachable-client-secret-0000000000000000',
      privateKeyPem: deadKey,
      webhookSecret: 'unreachable-webhook-secret-00000000000000000',
      webhookSecretPrevious: null,
    },
  }
}
