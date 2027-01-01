/**
 * Where the client finds the routes that Studio's pages call, by the beginnings of their ids (`ROUTES_OF` of `shell/platform.ts`), so that a
 * page loads the schemas of the routes it calls and not those of all of Studio. The build writes them (`build/route-parts.ts`), also for
 * the development server; here and in the tests there are none, and the client loads Studio's whole table.
 */
import type { Routes } from '@nexgile/platform-client'

export const STUDIO_ROUTE_PARTS: Record<string, () => Promise<Partial<Routes>>> = {}
