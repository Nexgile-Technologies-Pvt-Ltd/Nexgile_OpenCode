/**
 * Where the client finds every route, by the beginnings of their ids, for a call that no part of `ROUTES_OF` (`platform.ts`) has: the pages of
 * Settings, the account and the workspaces call a dozen of the 3,000 each. The build writes them (`build/route-parts.ts`), also for the
 * development server; here and in the tests there are none, and the client loads the whole table. A file of its own, loaded at the first such
 * call and together with the pages of Settings: it has 75 KB (15 KB on the wire), which the pages of Specs and Studio, with lists of their own, never need.
 */
import type { Routes } from '@nexgile/platform-client'

export const ROUTE_PARTS: Record<string, () => Promise<Partial<Routes>>> = {}
