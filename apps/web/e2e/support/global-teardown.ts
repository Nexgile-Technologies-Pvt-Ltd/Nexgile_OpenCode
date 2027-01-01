/**
 * Runs once after the web suite (WEB-11): every organisation a test of this run created must be
 * gone (the `org` fixture deletes each one in its teardown). It signs each owner in once and fails
 * the run naming any organisation of the run that platform-api still lists. Against staging
 * (`E2E_STORAGE_STATE_DIR`) the fixture keeps them, so nothing is checked.
 */
import { everyPart } from './admin.ts'
import { partsOn } from './parts.ts'
import { platformClient } from './platform.ts'
import { readRunOrgs, signedInRequestContext, STAGING_DIR } from './people.ts'

export default async function globalTeardown(): Promise<void> {
  if (STAGING_DIR()) return
  if (partsOn().length > 0) await everyPart('off')
  const orgs = readRunOrgs()
  if (orgs.length === 0) return
  const left: string[] = []
  for (const owner of [...new Set(orgs.map(o => o.owner))]) {
    const { request } = await signedInRequestContext(owner)
    try {
      const { items } = await platformClient(request).call('orgs.list', {})
      const listed = new Set(items.map(o => o.id))
      for (const org of orgs.filter(o => o.owner === owner && listed.has(o.id))) left.push(`${org.slug} (${org.id}, owner ${owner})`)
      const named = items.filter(o => o.name.startsWith('E2E ')).length
      console.log(`[web-e2e] ${owner}: ${orgs.filter(o => o.owner === owner).length} organisations made by this run, ${named} named "E2E …" still listed`)
    } finally {
      await request.dispose()
    }
  }
  if (left.length > 0) throw new Error(`The org fixture left ${left.length} organisation(s) of this run behind:\n${left.map(l => `  - ${l}`).join('\n')}`)
  console.log(`[web-e2e] every one of the run's ${orgs.length} organisations is deleted`)
}
