/**
 * With which version of the company map a release was made (CMP-5). The lines `company_map` of its files and the versions of the map say it, so nothing is kept for it: it is right for a release of
 * before, and a project can be released, and its releases say this, while the company map is switched off.
 */
import { keyOfShared } from '@nexgile/agent-spec/library'
import type { OrgTx } from '@nexgile/db'
import type { StudioMadeWith } from '@nexgile/platform-client'
import { openSources, type Viewer } from '../../company-map/access.ts'
import { headThatCounts } from '../../company-map/store.ts'
import { lastOfCopies, marksAt, versionAt } from '../../company-map/versions/store.ts'
import { copiesInFiles } from './store.ts'

/** The files of a release: a version of the project, and when somebody asked for the release. */
interface Released { projectId: string; projectVersion: number; askedAt: Date }

/**
 * The last version of the map, when the release was asked for, in which everything counted that the release has of it. That is the version of which the project was a copy. `at`: its moment.
 * Null: the release has nothing of the map. A package of another organisation has copies of a map that is not here: then the newest line of its files is all that is known.
 */
export async function mapOfRelease(tx: OrgTx, { projectId, projectVersion, askedAt }: Released): Promise<{ at: string; copies: number } | null> {
  const copies = (await copiesInFiles(tx, projectId, projectVersion)).flatMap(({ path, at }) => { const key = keyOfShared(path); const moment = Date.parse(at); return key === null || Number.isNaN(moment) ? [] : [{ ...key, at: new Date(moment).toISOString() }] })
  if (copies.length === 0) return null
  const last = [...(await lastOfCopies(tx, copies)).values()]
  // a version that waits to be measured is not in use yet, and nothing was made with it
  const { waits, versionAt: counts } = await headThatCounts(tx)
  const asked = askedAt.toISOString()
  const until = !waits ? asked : counts === null ? null : counts.toISOString() < asked ? counts.toISOString() : asked
  const then = until === null ? undefined : (await versionAt(tx, until))?.at.toISOString()
  const at = last.length === 0 || then === undefined ? copies.reduce((newest, copy) => (copy.at > newest ? copy.at : newest), '') : last.reduce<string>((first, one) => (one !== null && one < first ? one : first), then)
  return { at, copies: copies.length }
}

/** The same for somebody who looks at the release: a version in which nothing changed that they may see is none for them, as on the pages of the map. */
export async function madeWith(tx: OrgTx, viewer: Viewer, release: Released): Promise<StudioMadeWith | null> {
  const found = await mapOfRelease(tx, release)
  if (!found) return null
  const marks = await marksAt(tx, await openSources(tx, viewer), [found.at])
  return { version: marks.get(found.at) ?? { at: found.at, number: null }, copies: found.copies }
}
