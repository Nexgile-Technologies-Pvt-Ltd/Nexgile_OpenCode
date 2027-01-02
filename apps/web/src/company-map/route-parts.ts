/**
 * Where the client finds the routes of the company map, by the beginnings of their ids (`ROUTES_OF` of `shell/platform.ts`), so that the page of an entry loads the
 * schemas of the routes it calls and not those of the whole map (#2516). The build writes them (`build/route-parts.ts`), also for the development server; here
 * and in the tests there are none, and the client loads the map's whole table.
 */
import type { Routes } from '@nexgile/platform-client'

export const MAP_ROUTE_PARTS: Record<string, () => Promise<Partial<Routes>>> = {}
