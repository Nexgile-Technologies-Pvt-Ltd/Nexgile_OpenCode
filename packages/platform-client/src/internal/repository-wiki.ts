/**
 * WIS-3: the wikis of a workspace's repositories for the agents that work in it (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/repository-wiki   runner.repositoryWiki   the session token
 *
 * The workspace and its organisation come from the credential, so only the wikis of repositories that are checked out in this
 * workspace are ever given. Without `page` and `query` the answer has the first page of each (what a thread starts with); with
 * `page` that page, with `query` the parts that hold its words.
 *
 * `personId` names whom the session works for. It decides only where the organisation wants repositories to be read by people who
 * can open them at the Git host: then nobody known gets nothing, and somebody known gets the wikis of those that they can open.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { WIKI_LIMITS, WikiSlug } from '../schemas/repository-wiki.ts'

/** The part of the route after `/internal/v1/runner/`. */
export const REPOSITORY_WIKI_ROUTE = 'repository-wiki'

export const RunnerWikiRequest = z.strictObject({
  personId: z.uuid().nullable(),
  /** Its full name, when the workspace has several. */
  repository: z.string().min(1).max(300).optional(),
  page: WikiSlug.optional(),
  query: z.string().trim().min(1).max(200).optional(),
})
export type RunnerWikiRequest = z.infer<typeof RunnerWikiRequest>

/** A page as it is written: behind a sentence stands `[[path:18-44]]`, the lines that show it. */
export const RunnerWikiPage = z.object({
  repository: z.string().max(300),
  slug: z.string().max(WIKI_LIMITS.slugChars),
  title: z.string().max(WIKI_LIMITS.titleChars),
  /** The commit that its lines were compared with. */
  commit: z.string().max(64),
  parts: z
    .array(
      z.object({
        /** Empty: what stands before the first heading. */
        heading: z.string().max(WIKI_LIMITS.titleChars),
        text: z.string().max(200_000),
        isByHand: z.boolean(),
        /** The code beside it changed after a person wrote it, and nobody has looked at it since. */
        isToLookAt: z.boolean(),
      }),
    )
    .max(WIKI_LIMITS.sections),
})
export type RunnerWikiPage = z.infer<typeof RunnerWikiPage>

export const RunnerWiki = z.object({
  /** The wikis with something to read, in the order of the workspace's repositories. */
  wikis: z.array(z.object({ repository: z.string().max(300), pages: z.array(z.object({ slug: z.string().max(WIKI_LIMITS.slugChars), title: z.string().max(WIKI_LIMITS.titleChars), parent: z.string().max(WIKI_LIMITS.slugChars).nullable() })).max(WIKI_LIMITS.pages) })).max(20),
  pages: z.array(RunnerWikiPage).max(20),
  /** Null: nothing was searched. */
  hits: z.array(z.object({ repository: z.string().max(300), page: z.string().max(WIKI_LIMITS.slugChars), title: z.string().max(WIKI_LIMITS.titleChars), heading: z.string().max(WIKI_LIMITS.titleChars), text: z.string().max(400) })).max(200).nullable(),
})
export type RunnerWiki = z.infer<typeof RunnerWiki>
