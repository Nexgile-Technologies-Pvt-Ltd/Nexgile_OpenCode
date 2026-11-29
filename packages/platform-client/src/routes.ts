/**
 * ROUTES: the one route table of apps/platform-api, assembled from the schema files of each area.
 * Every endpoint issue adds its schema file under `schemas/` and its routes here (PLT-13 owns the route rules).
 */
import { HEALTH_ROUTES } from './schemas/health.ts'

export const ROUTES = {
  ...HEALTH_ROUTES,
} as const

export type Routes = typeof ROUTES
export type RouteId = keyof Routes
