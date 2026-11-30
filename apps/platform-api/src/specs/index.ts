/**
 * The specs module (SPC-01, SPC-02's `collab/`): the handlers of every `specs.*` route, for the handler map of `createHandlers`
 * (src/handlers.ts). The resolvers the routes' `authorize()` calls use are registered at startup by main.ts
 * (`registerSpecsResolvers`).
 */
import type { SPECS_COLLAB_ROUTES, SPECS_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { activityHandlers } from './activity.ts'
import { collabHandlers } from './collab/handlers.ts'
import { documentHandlers } from './documents.ts'
import { memberHandlers } from './members.ts'
import { projectHandlers } from './projects.ts'
import { repositoryHandlers } from './repositories.ts'
import { specHandlers } from './specs.ts'

export function specsHandlers(deps: AppDeps): Handlers<typeof SPECS_ROUTES & typeof SPECS_COLLAB_ROUTES> {
  return {
    ...projectHandlers(deps),
    ...memberHandlers(deps),
    ...repositoryHandlers(deps),
    ...specHandlers(deps),
    ...documentHandlers(deps),
    ...activityHandlers(),
    ...collabHandlers(deps),
  }
}
