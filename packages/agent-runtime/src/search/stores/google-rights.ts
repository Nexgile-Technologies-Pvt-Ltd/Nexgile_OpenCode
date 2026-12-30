/**
 * What an account at Google may do in its project beside what the Runtime needs there (KNW-1, docs/agents/company-index.md, "What the account needs").
 * Google says it to every account about itself. Read on 30 December 2026:
 * - which of these rights it has: https://docs.cloud.google.com/resource-manager/reference/rest/v3/projects/testIamPermissions
 * - which role has which right: https://docs.cloud.google.com/iam/docs/roles-permissions
 */
import { type HttpLine, listOf, loose } from './store.ts'

const ANSWERS_AT = 'cloudresourcemanager.googleapis.com'
/** No index needs them. A role for the whole project, such as Owner or Editor, has them. */
const NEVER_NEEDED = ['resourcemanager.projects.setIamPolicy', 'iam.serviceAccountKeys.create', 'compute.instances.create', 'storage.buckets.delete']

/** `beside`: what else this use does not need. Rejects where nobody answers, or the account may not ask. */
export async function heldAtGoogle({ home, ask }: HttpLine, beside: readonly string[], signal: AbortSignal): Promise<string[]> {
  const permissions = [...beside, ...NEVER_NEEDED]
  const { answer } = await ask({ method: 'POST', host: ANSWERS_AT, path: `/v3/${home.split('/').slice(0, 2).join('/')}:testIamPermissions`, body: { permissions } }, signal)
  const held = new Set(listOf(loose(answer).permissions))
  return permissions.filter((one) => held.has(one))
}
