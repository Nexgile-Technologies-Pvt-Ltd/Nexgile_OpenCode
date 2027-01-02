/** CTL-8 (#2388): secrets of one person, as the tests of the page and of a workspace need them. */
import { expect } from '@playwright/test'
import { PERSONAL_SECRETS_FLAG, type PlatformClient, type PutPersonalSecretBody } from '@nexgile/platform-client'
import { literal, systemSql } from '../specs/support/agents.ts'
import { setFlag } from './admin.ts'
import type { TestOrg } from './fixtures.ts'
import { asOwner } from './workspace.ts'

export async function turnOwnSecretsOn(org: TestOrg, isOn = true): Promise<void> {
  await setFlag(PERSONAL_SECRETS_FLAG, isOn ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await asOwner(org, (c) => c.call('flags.org', { params: { orgId: org.id } }))).flags[PERSONAL_SECRETS_FLAG], { timeout: 30_000 }).toBe(isOn)
}

/** As the page does it, for the person of the client: a new one, or a new value for the one that is there. */
export async function addOwnSecret(c: PlatformClient, org: Pick<TestOrg, 'id'>, name: string, value: string, more: Pick<PutPersonalSecretBody, 'workspaceIds' | 'repositoryIds'> & { endsAt?: string } = {}): Promise<void> {
  const params = { orgId: org.id }
  const there = (await c.call('me.secrets.list', { params })).items.find((one) => one.name === name)
  const { endsAt = null, ...places } = more
  await c.call('me.secrets.put', { params: { ...params, name }, body: { value, everywhere: !places.workspaceIds && !places.repositoryIds, ...places, endsAt, expectedVersion: there?.version ?? null } })
}

/** What the database has of a person's: never a value. */
export async function ownSecretsAre(org: Pick<TestOrg, 'id'>, email: string): Promise<{ name: string; version: number; bytes: number }[]> {
  const out = await systemSql([`select s.name, s.version, s.value_bytes as bytes from personal_secrets s join users u on u.id = s.user_id where s.org_id = ${literal(org.id)} and u.primary_email = ${literal(email)} order by s.name`])
  return JSON.parse(out.trim().split('\n').at(-1)!)[0]
}
