/**
 * The words for the space that is open (ADR 0014).
 *
 * A person works in their personal space or in an organisation, and a page must never call the first by the
 * second's name. A sentence that names the open space is therefore written twice in en.json: as it reads in an
 * organisation, under its key (`web.settings.usage.description`), and as it reads in a personal space, under the
 * same key with i18next's context suffix (`web.settings.usage.description_personalSpace`).
 *
 * Nothing chooses between the two at the place a string is shown. `OrgRoute` puts every page of a personal space
 * under `SpaceWording`, which gives those pages an i18n instance that asks for the `personalSpace` context on every
 * lookup; i18next reads the variant when there is one and the key itself when there is not. So a page says the right
 * thing as soon as en.json holds the second wording, and a sentence that reads the same in both stays one key.
 *
 * Two kinds of code are outside that: a page or part that is not under one space (the header, the inbox and the
 * account pages show every space's things), and code that translates without React's hook (`i18n.t`). They pass
 * `spaceWording(space)` as options, which words the sentence for that space wherever it is shown.
 *
 * The shared app (`packages/app-ui`) on a workspace page has a React root of its own, which no provider around the
 * page reaches. The page mounts it with `wordingOf(cloudWorkspaceI18n(usePageWording()))`: the app's words follow the
 * page's, and a sentence that is only true on a person's computer ("in all workspaces") reads its `_cloudWorkspace`
 * variant.
 * `__tests__/space-wording.test.tsx` holds the guard: every sentence of the web app that says "organisation" has a
 * personal wording or a recorded reason for having none, and code that translates without the hook asks for it.
 */
import { useContext, type ReactElement, type ReactNode } from 'react'
import type { i18n as I18n } from 'i18next'
import { getI18n, I18nContext, I18nextProvider } from 'react-i18next'
import { CLOUD_WORKSPACE_CONTEXT, NO_AI_CONTEXT, PERSONAL_SPACE_CONTEXT } from '@nexgile/shared/i18n'
import { useFlag } from './flags'
import { useKnownSession } from './session'

/**
 * Options that ask for a sentence as it reads in `space`: `t(key, { ...spaceWording(space), count })`. For code that
 * is not under one space's route, or that translates without the hook. The answer always names a context, so it
 * also holds inside another space's pages: an organisation's notification listed in a personal space's page reads
 * as an organisation's (`context: undefined` is no context to i18next).
 */
export function spaceWording(space: { personal?: boolean } | null | undefined): { context: string | undefined } {
  return { context: space?.personal === true ? PERSONAL_SPACE_CONTEXT : undefined }
}

/** The wording for the space with this id among the person's spaces: a notification or a token names its space by id. */
export function wordingOfSpace(memberships: readonly { orgId: string; personal?: boolean }[] | null | undefined, orgId: string | null | undefined): { context: string | undefined } {
  return spaceWording(memberships?.find(m => m.orgId === orgId))
}

/**
 * The wording for a sentence about all of a person's spaces (the inbox's filter, an account page): when one of them
 * is their personal space, such a sentence says "space" where it would say "organisation".
 */
export function everySpaceWording(memberships: readonly { personal?: boolean }[] | null | undefined): { context: string | undefined } {
  return spaceWording(memberships?.find(m => m.personal === true))
}

/** `everySpaceWording()` of the signed-in person's spaces. */
export function useEverySpaceWording(): { context: string | undefined } {
  return everySpaceWording(useKnownSession().session?.memberships)
}

type Args = readonly unknown[]

const isOptions = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The arguments of a `t` call with `context` added. */
function withContext(args: Args, context: string): unknown[] {
  const [key, second, third] = args
  // Spread last: a caller's `context`, also one it sets to undefined (`spaceWording()` for an organisation), wins
  if (typeof second === 'string') return [key, { defaultValue: second, context, ...(isOptions(third) ? third : {}) }]
  return [key, { context, ...(isOptions(second) ? second : {}) }]
}

/** The context only for a key that has the variant: the others keep the one that `base` or the caller asks for. */
function withVariant(context: string) {
  return (args: Args, base: I18n): unknown[] => {
    const [key, ...rest] = args
    // with the options, for a variant with a plural is found by its count
    return typeof key === 'string' && base.exists(`${key}_${context}`, rest.find(isOptions)) ? withContext(args, context) : [...args]
  }
}

/**
 * The arguments of a `t` call with the personal space's context added: `t(key)`, `t(key, options)`,
 * `t(key, defaultValue)` and `t(key, defaultValue, options)`. A context the caller names itself wins.
 */
export function withPersonalSpaceContext(args: Args): unknown[] {
  return withContext(args, PERSONAL_SPACE_CONTEXT)
}

type Translate = (...args: unknown[]) => unknown
type FixedT = Translate & { lng?: unknown; ns?: unknown; keyPrefix?: unknown }

/**
 * Makes instances whose lookups run through `change`. Such an instance is `base` in every other way (language, strings,
 * events): only `t` and `getFixedT`, which React's hook reads, differ. One per base instance.
 */
function scopedInstances(change: (args: Args, base: I18n) => unknown[]): (base: I18n) => I18n {
  const made = new WeakMap<I18n, I18n>()
  const own = new WeakSet<I18n>()
  return base => {
    if (own.has(base)) return base
    const known = made.get(base)
    if (known) return known
    const t: Translate = (...args) => (base.t as unknown as Translate)(...change(args, base))
    const getFixedT = (...fixedArgs: unknown[]): FixedT => {
      const fixed = (base.getFixedT as unknown as (...a: unknown[]) => FixedT)(...fixedArgs)
      const wrapped: FixedT = (...args) => fixed(...change(args, base))
      wrapped.lng = fixed.lng
      wrapped.ns = fixed.ns
      wrapped.keyPrefix = fixed.keyPrefix
      return wrapped
    }
    const instance = new Proxy(base, {
      get(target, property) {
        if (property === 't') return t
        if (property === 'getFixedT') return getFixedT
        const value: unknown = Reflect.get(target, property, target)
        // The instance's own methods run on the instance itself, so its events and its language stay one
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
      },
    })
    made.set(base, instance)
    own.add(instance)
    return instance
  }
}

/** `base` with the personal space's context on every lookup. */
export const personalSpaceI18n = scopedInstances(withPersonalSpaceContext)

/**
 * `base` as the shared app reads it in a cloud workspace: a key that has a `_cloudWorkspace` variant is read with it,
 * every other one as `base` reads it (in a personal space with the personal wording).
 */
export const cloudWorkspaceI18n = scopedInstances(withVariant(CLOUD_WORKSPACE_CONTEXT))

/**
 * `base` in an organisation that uses no AI: a sentence that offers or explains what an agent does has a `_noAi` variant, which says what
 * people do there; every other sentence is read as `base` reads it.
 */
export const noAiI18n = scopedInstances(withVariant(NO_AI_CONTEXT))

/**
 * The instance this part of the page reads its words from: under a personal space's route, the one that asks for
 * the personal wording. Undefined outside every provider (the development page), where the app's own instance is
 * read. Not the `i18n` of `useTranslation()`: react-i18next returns a copy of the instance there, made from the
 * instance's own fields at that moment, and the copy translates as an organisation's page does.
 */
export function usePageWording(): I18n | undefined {
  return useContext(I18nContext)?.i18n
}

/**
 * For a React root of its own (the shared app on a workspace page): what is rendered in it reads its words from
 * `i18n`, the instance of the page that mounts it (`usePageWording()`), and so has that page's wording.
 */
export function wordingOf(i18n: I18n | undefined): (children: ReactElement) => ReactElement {
  return children => (i18n ? <I18nextProvider i18n={i18n}>{children}</I18nextProvider> : children)
}

/**
 * The pages of one space: in a personal space every string below reads its personal wording where it has one. The
 * provider is there for an organisation too, so going from one space to another keeps the pages' place in the tree.
 */
export function SpaceWording({ personal, usesAi = true, children }: { personal: boolean; usesAi?: boolean; children: ReactNode }) {
  // The instance itself (see `usePageWording`), so the personal one is made once and its language is never a copy's
  const i18n = usePageWording() ?? getI18n()
  const own = personal ? personalSpaceI18n(i18n) : i18n
  return <I18nextProvider i18n={usesAi ? own : noAiI18n(own)}>{children}</I18nextProvider>
}

/** `SpaceWording` for the space with this id, which also knows whether it uses AI. */
export function WordingOfOrg({ orgId, personal, children }: { orgId: string; personal: boolean; children: ReactNode }) {
  return <SpaceWording personal={personal} usesAi={useFlag('cloud.ai', orgId)}>{children}</SpaceWording>
}
