/**
 * How Bitbucket names a repository, in an answer and in an event. In a file of its own, because the program that a customer
 * runs reads events too (`apps/relay`), and nothing that asks Bitbucket may come into it with them.
 */
import { objectOf, type Obj } from '../ref-updates.ts'

const CLOUD = /^[\w.-]{1,128}\/[\w.-]{1,128}$/
const PROJECT = /^~?[\w.@-]{1,128}$/
const SLUG = /^[\w.-]{1,128}$/

/** Bitbucket Cloud: a repository's name, `<workspace>/<repository>`; null for what is none. */
export const cloudNameOf = (v: unknown): string | null => (typeof v === 'string' && CLOUD.test(v) ? v : null)

/** Bitbucket Data Center: a repository's name, `<PROJECT>/<repository>`; null for what is none. */
export function serverNameOf(repository: Obj | null): string | null {
  const key = objectOf(repository?.project)?.key
  const slug = repository?.slug
  return typeof key === 'string' && PROJECT.test(key) && typeof slug === 'string' && SLUG.test(slug) ? `${key}/${slug}` : null
}
