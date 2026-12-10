/**
 * SAG-03's Skills Library, the runner's side (step 3, under PLT-15's rules for runner routes):
 *
 * GET /internal/v1/runner/library-skills                             runner.librarySkills.list    the session token
 * GET /internal/v1/runner/library-skills/:name/versions/:version/bundle  runner.librarySkills.bundle  the session token
 *
 * The workspace comes from the credential: the list holds the newest approved version of each active skill of the
 * organisation that is for everyone or installed in this workspace (`revision` is `disabled`, with no skill, while the
 * library's kill switch is off), and the bundle route streams the tar of a version that list may hold, never a signed
 * address (a runner gets no signed URL, PLT-17). `organisation` names the library as Settings shows it: the
 * organisation's name and its library page as a path of the web app (never an address).
 *
 * Answers accept extra fields, as every runner answer does, so the platform can add one without breaking runners.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { LIBRARY_BUNDLE_CONTENT_TYPE, LIBRARY_BUNDLE_MAX_BYTES, LIBRARY_SKILL_NAME } from '../skills-library.ts'

/** The part of the list route after `/internal/v1/runner/`. */
export const LIBRARY_SKILLS_ROUTE = 'library-skills'

/** The tar's content type, and at most this many bytes of it (the library's own limit). */
export const RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE = LIBRARY_BUNDLE_CONTENT_TYPE
export const RUNNER_LIBRARY_BUNDLE_MAX_BYTES = LIBRARY_BUNDLE_MAX_BYTES

const SkillName = z.string().min(1).max(64).regex(LIBRARY_SKILL_NAME)

export const RunnerLibrarySkillList = z.object({
  revision: z.string().regex(/^(?:[0-9a-f]{64}|disabled)$/),
  skills: z
    .array(
      z.object({
        skillId: z.uuid(),
        name: SkillName,
        version: z.number().int().min(1),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        sizeBytes: z.number().int().min(0),
      }),
    )
    .max(1000),
  /**
   * The organisation as Settings shows its library: its name, and the library's page as a path of the web app
   * (`/o/<slug>/specs/skills-library`). A path, not an address: no answer to a runner holds an `http` URL.
   */
  organisation: z.object({ name: z.string().min(1).max(200), path: z.string().regex(/^\/o\/[^/?#\s]{1,100}\/specs\/skills-library$/) }),
})
export type RunnerLibrarySkillList = z.infer<typeof RunnerLibrarySkillList>

export const RunnerLibraryBundleParams = z.strictObject({
  name: SkillName,
  version: z.coerce.number().int().min(1).max(1_000_000),
})
export type RunnerLibraryBundleParams = z.infer<typeof RunnerLibraryBundleParams>
