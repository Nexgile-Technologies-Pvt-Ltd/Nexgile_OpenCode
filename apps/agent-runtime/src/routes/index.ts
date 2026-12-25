/** All routes of the Runtime. What is not here is not served. */
import type { Route } from '../http/routes.ts'
import { accessKeyRoutes } from './access-keys.ts'
import { apiFileRoute } from './api-file.ts'
import { healthRoutes } from './health.ts'
import { meRoutes } from './me.ts'
import { peopleRoutes } from './people.ts'
import { runTroubleRoutes } from './run-troubles.ts'

export const ROUTES: readonly Route[] = [...healthRoutes, apiFileRoute(() => ROUTES), ...meRoutes, ...peopleRoutes, ...accessKeyRoutes, ...runTroubleRoutes]
