/**
 * The local stack's model addresses the provider form accepts (WEB-06 step 4): `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`,
 * a comma list of exact `host:port` entries that OPS-01's `cloud:dev` sets to the fake model's addresses
 * (`127.0.0.1:4120,host.docker.internal:4120`), passed to RUN-11's `checkCloudEndpointUrl` as `allowHosts`.
 *
 * Never set for staging or production builds (`build/guards.ts` fails a production build that has it). An entry that
 * `checkCloudEndpointUrl` would refuse (no port, `*`, a range, upper case after trimming…) is dropped here, so the
 * check never throws in the page; with the variable unset the list is empty.
 */
import { parseAllowHosts } from '@nexgile/shared/config/cloud-endpoint-url'

/** The entries of `value` that RUN-11's check takes, in order, without repeats. */
export function parseDevEndpointHosts(value: string | undefined): string[] {
  const hosts: string[] = []
  for (const raw of (value ?? '').split(',')) {
    const entry = raw.trim().toLowerCase()
    if (!entry || hosts.includes(entry)) continue
    try {
      parseAllowHosts([entry])
      hosts.push(entry)
    } catch {
      // Not an exact host:port: left out, so the form's check never throws
    }
  }
  return hosts
}

/** The build's list (empty unless the development build set the variable). */
export function devEndpointHosts(value: string | undefined = import.meta.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS): string[] {
  return parseDevEndpointHosts(value)
}
