/**
 * What the projects of an organisation offer to each other (FLW-5; migration studio_release_offers.sql says what `offers` means). It was written when
 * each release was signed, so nothing here opens a package. A release of a project that is shut to the person is not in any answer: its policy
 * leaves it out.
 */
import { offersFor, type PackageOffer } from '@nexgile/agent-spec/others'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PACKAGES_LIMITS as L, type StudioPackageList, type StudioPackageReleases } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

/** Numbers as numbers: 3.10.0 comes after 3.9.0. A draft, 3.10.0-draft.2, counts as before the release with the same numbers. */
const inOrder = (tx: OrgTx) => tx.fragment`string_to_array(split_part(r.version, '-', 1), '.')::numeric[] desc, r.version like '%-%', r.published_at desc, r.id desc`

type Offers = StudioPackageReleases['releases'][number]['offers']
type Shape = { properties?: Record<string, Shape>; required?: string[]; items?: Shape }
/** The database keeps the order of a list, and not that of the fields of a shape. So what has to be there stands first, in the order of whoever wrote it. */
function inTheirOrder(shape: Shape): Shape {
  const { properties, required = [], items } = shape
  if (items) return { ...shape, items: inTheirOrder(items) }
  if (!properties) return shape
  const names = new Set([...required.filter((name) => Object.hasOwn(properties, name)), ...Object.keys(properties)])
  return { ...shape, properties: Object.fromEntries([...names].map((name) => [name, inTheirOrder(properties[name]!)])) }
}
const asWritten = (offers: Offers): Offers => offers.map(({ expects, ...offer }) => {
  const { input, output, ...more } = expects as unknown as { input: Shape; output?: Shape }
  return { ...offer, expects: { ...more, input: inTheirOrder(input), ...(output && { output: inTheirOrder(output) }) } as unknown as typeof expects }
})
const sizeOf = (offers: unknown): number => JSON.stringify(offers).length

export async function packagesFor(tx: OrgTx, caller: string): Promise<StudioPackageList> {
  const rows = await tx.named('studio.packages.list')<StudioPackageList['packages'][number]>`
    select name, title, "projectId", unit, version, offers from (
      select distinct on (r.package) r.package as name, p.title, coalesce(p.branch_of, p.id) as "projectId", u.name::text as unit, r.version, o.offers
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
        left join org_units u on u.org_id = p.org_id and u.id = p.unit_id
        cross join lateral (
          select coalesce(jsonb_agg(one - 'openTo' order by at) filter (where one->'openTo' ? ${caller}), '[]') as offers
          from jsonb_array_elements(coalesce(r.offers, '[]')) with ordinality as each_one (one, at)
        ) o
      where r.org_id = ${tx.orgId} and r.state = 'published' and not r.for_tests and r.package <> ${caller}
      order by r.package, o.offers = '[]', ${inOrder(tx)}
    ) newest order by offers = '[]', lower(title), name limit ${L.packages + 1}`
  const packages: StudioPackageList['packages'] = []
  let size = 0
  for (const row of rows.slice(0, L.packages)) {
    size += sizeOf(row.offers)
    if (size > L.answer && packages.length > 0) break
    packages.push({ ...row, offers: asWritten(row.offers) })
  }
  return { packages, more: packages.length < rows.length }
}

export async function packageFor(tx: OrgTx, name: string, caller: string): Promise<StudioPackageReleases> {
  const rows = await tx.named('studio.packages.get')<{ title: string; projectId: string; version: string; publishedAt: Date; offers: PackageOffer[] | null }>`
    select p.title, coalesce(p.branch_of, p.id) as "projectId", r.version, r.published_at as "publishedAt", r.offers
    from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
    where r.org_id = ${tx.orgId} and r.package = ${name} and r.state = 'published' and not r.for_tests order by ${inOrder(tx)} limit ${L.releases}`
  const [newest] = rows
  if (!newest) throw new ApiError('not_found', 'No release of this package is here.')
  const releases: StudioPackageReleases['releases'] = []
  let size = 0
  for (const { version, publishedAt, offers } of rows) {
    const some = asWritten(offersFor(offers ?? [], caller) as unknown as Offers)
    size += sizeOf(some)
    if (size > L.answer && releases.length > 0) break
    releases.push({ version, publishedAt: publishedAt.toISOString(), offers: some })
  }
  return { name, title: newest.title, projectId: newest.projectId, releases }
}
