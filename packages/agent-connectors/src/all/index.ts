/** The whole catalogue at once, for a program on a server or a command. A page loads only the systems that it needs: `loadApp`, `factsFor`. */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { factsOf } from '../catalogue/facts.ts'
import APPS_FILE from '../catalogue/files/all.ts'
import type { AppDescription } from '../schema/index.ts'

export const APPS: Readonly<Record<string, AppDescription>> = APPS_FILE

/** What `checkPackage` takes as `apps`, so that a package with a ready connection can be checked. */
export const ALL_FACTS: AppCatalogue = Object.fromEntries(Object.entries(APPS).map(([id, app]) => [id, factsOf(app)]))
