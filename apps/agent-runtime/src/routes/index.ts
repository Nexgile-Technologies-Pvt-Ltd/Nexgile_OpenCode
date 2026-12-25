/** All routes of the Runtime. What is not here is not served. */
import type { Route } from '../http/routes.ts'
import { healthRoutes } from './health.ts'

export const ROUTES: readonly Route[] = [...healthRoutes]
