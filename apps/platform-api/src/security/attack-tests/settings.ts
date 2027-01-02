/**
 * Which names may be the target of an attack test besides those under `.test` (SCN-6, docs/cloud/attack-tests.md#which-names-may-be-a-target): `PLATFORM_ATTACK_TEST_DOMAINS`.
 *
 * `.test` stands for no name of the internet, so without this setting a target is an address of our own tests or of a network whose DNS gives out such names. Whoever runs
 * the installation opens more, domain by domain: it is their yes to what leaves from here. Everything else holds for these names too: the switch, the proof before each
 * run, the agreement with its hours, no inner address and no service of a cloud.
 */
import { isIP } from 'node:net'
import { siteOf } from '../../modules/previews/site.ts'

const NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The domains of the setting. `own`: the hosts of this installation, which nobody tests from here. */
export function parseAttackTestDomains(value: string | undefined, own: readonly string[], problems: string[]): readonly string[] {
  const wrong = (raw: string, why: string) => problems.push(`PLATFORM_ATTACK_TEST_DOMAINS: "${raw.slice(0, 60)}" ${why}`)
  const sites = new Set(own.map((host) => siteOf(host)))
  const out = new Set<string>()
  for (const raw of (value ?? '').split(',').map((one) => one.trim()).filter(Boolean)) {
    const domain = raw.toLowerCase().replace(/\.$/, '')
    if (domain.length > 200 || isIP(domain) || !NAME.test(domain)) wrong(raw, 'is not a domain such as staging.example.org')
    // `co.uk`: each name below it is a site of its own
    else if (siteOf(`x.${domain}`) !== siteOf(domain)) wrong(raw, 'is an ending that many people have names under, not a domain of somebody')
    else if (sites.has(siteOf(domain))) wrong(raw, 'belongs to this installation itself')
    else out.add(domain)
  }
  return Object.freeze([...out])
}
