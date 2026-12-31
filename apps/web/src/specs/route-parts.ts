/**
 * Where the client finds the routes of the Specs area, by the beginnings of their ids (`ROUTES_OF` of `shell/platform.ts`), so that a page
 * loads the schemas of the routes it calls and not those of all 2,700. The build writes them (`build/route-parts.ts`), also for the
 * development server; here and in the tests there are none, and the client loads the whole table.
 */
import type { Routes } from '@nexgile/platform-client'

export const SPECS_ROUTE_PARTS: Record<string, () => Promise<Partial<Routes>>> = {}
