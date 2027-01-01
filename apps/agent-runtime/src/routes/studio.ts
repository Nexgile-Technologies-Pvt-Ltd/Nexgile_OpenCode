/** The releases that Nexgile Studio has for this Runtime (STU-12), docs/agents/connect-studio.md. An operator installs one from here; activating it is another step. */
import { findReleasesOf, getStudioLink, getStudioReleases, ROLES } from '@nexgile/agent-runtime/store'
import type { StudioLinkRelease } from '@nexgile/agent-spec/studio-link'
import { StudioAway, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { isStudioOnPages } from '../studio-trust-part.ts'
import { Installed, installedAnswer } from './releases.ts'
import { isSignerTrusted } from './studio-page.ts'

const Connection = z.object({
  /** What the people in Studio call this Runtime, and their organisation. */
  name: z.string(),
  organization: z.string(),
  heardAt: Time.nullable(),
  /** Why Studio does not hear this Runtime any more, such as `runtime_unknown`. */
  refused: z.string().nullable(),
  /** How far the clock of this server is behind Studio's, in milliseconds. */
  clockBehindMs: z.int(),
  /** Whether releases with the key that signs in Studio now can be installed here. Null: Studio has not said which it is. */
  isSignerTrusted: z.boolean().nullable(),
  /** Whether administrators of every area trust a key on the page "Studio". False: it stands in the settings file ("releases.keys"). */
  isOnPages: z.boolean(),
})

const StudioRelease = z.object({
  package: z.string(),
  version: z.string(),
  digest: z.string(),
  bytes: z.int(),
  /** `taken_back`: those who released it do not want it to be used any more. */
  state: z.enum(['published', 'taken_back']),
  /** The same release in this area. */
  installed: z.object({ id: Id, state: z.enum(['installed', 'retired', 'revoked']), isActive: z.boolean() }).nullable(),
  /** These files are here with an earlier signature, and Studio has a later one, with the report of newer tests. Installing it changes nothing else. */
  isSignedAgain: z.boolean(),
})

type Here = Omit<Awaited<ReturnType<typeof findReleasesOf>>[number], 'digest'>
const hereAs = (here: Here | undefined, state: StudioLinkRelease['state'], signedAt: string | undefined): Pick<z.infer<typeof StudioRelease>, 'installed' | 'isSignedAgain'> => ({
  installed: here ? { id: here.id, state: here.state, isActive: here.isActive } : null,
  isSignedAgain: here !== undefined && state === 'published' && signedAt !== undefined && Date.parse(signedAt) > here.signedAt.getTime(),
})

export const studioRoutes = [
  route({
    id: 'studio.releases',
    method: 'GET',
    path: '/api/v1/areas/:area/studio/releases',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The releases that Studio has for this Runtime, as it said last, and which of them this area has. One that is only for tests is not in the list of an area for the real work, which takes no such release, and one that Studio has for some areas is in the lists of those. `connection` is null while the two are not connected.',
    answer: z.object({ connection: Connection.nullable(), releases: z.array(StudioRelease) }),
    handle: async ({ runtime, area }) => {
      const link = runtime.studio && (await runtime.store.asAdministrator(getStudioLink, 'studio.link'))
      if (!runtime.studio || !link) return { connection: null, releases: [] }
      const releases = await runtime.studio.releases()
      const { name, organization, heardAt, refused, clockBehindMs } = link
      const signer = await isSignerTrusted(runtime, await runtime.store.asAdministrator(getStudioReleases, 'studio.releases'))
      const isForTests = runtime.settings.areas.some(({ id, forTests }) => id === area && forTests)
      return runtime.store.inArea(area, async (tx) => {
        const there = new Map((await findReleasesOf(tx, releases.map(({ digest }) => digest))).map(({ digest, ...release }) => [digest, release]))
        return {
          connection: { name, organization, heardAt, refused, clockBehindMs, isSignerTrusted: signer, isOnPages: isStudioOnPages(runtime.settings) },
          releases: releases.filter(({ digest, forTests, areas }) => ((!forTests || isForTests) && (areas?.includes(area) ?? true)) || there.has(digest)).map(({ package: of, version, digest, file, state, signedAt }) => ({ package: of, version, digest, bytes: file.bytes, state, ...hereAs(there.get(digest), state, signedAt) })),
        }
      }, 'studio.releases')
    },
  }),
  route({
    id: 'studio.install',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/releases/:digest/install',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Fetches a release of the list from Studio and installs it. Its signature is checked like that of every other file, so Studio alone brings nothing in. New runs do not take it before it is activated.',
    params: z.object({ area: z.string(), digest: z.string().regex(/^[0-9a-f]{64}$/) }),
    errors: ['bad_request', 'conflict'],
    answer: { own: 'The release. 201: it is new. 200: exactly this release was installed before', json: { 200: Installed, 201: Installed } },
    handle: async ({ runtime, area, caller, params: { digest } }) => {
      const release = (await runtime.studio?.releases())?.find((one) => one.digest === digest)
      if (!release) throw new HttpError('not_found', 'Studio has no such release for this Runtime.')
      // an update of a signature is for where it is already, and that says the check of the file
      if (release.areas && !release.areas.includes(area)) throw new HttpError('conflict', `${release.package} ${release.version} is for other areas, as its way in Studio says.`, { reason: 'other_area' })
      if (release.state === 'taken_back') throw new HttpError('conflict', `${release.package} ${release.version} was taken back in Studio. Install another version.`, { reason: 'taken_back' })
      const archive = await runtime.studio!.fileOf(release).catch((err: unknown) => {
        if (err instanceof StudioAway) throw new HttpError('unavailable', `The file did not arrive from Studio (${err.saidCode}). Try again, or install the release as a file.`, { reason: 'studio_away', headers: { 'retry-after': '30' } })
        if (err instanceof StudioRefused) throw new HttpError('conflict', err.code === 'not_found' ? 'Studio does not have this release any more.' : `Studio does not hear this Runtime (${err.code}).`, { reason: err.code })
        throw err
      })
      return installedAnswer(runtime, area, await runtime.releases.install({ areaId: area, archive, actor: actorOf(caller), from: 'studio', expected: digest }))
    },
  }),
]
