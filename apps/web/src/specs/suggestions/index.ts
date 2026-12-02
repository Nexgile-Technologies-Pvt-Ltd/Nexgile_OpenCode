/**
 * SPC-04 on the spec page: registers Suggesting (SPC-03's `registerSuggestModeController`) before the page first
 * draws, so a Commenter opens in Suggesting. Imported once by the spec page; in the browser only (unit tests that
 * import the page keep SPC-03's registry empty), and a hot reload removes the registration before the module runs
 * again.
 */
import { platform } from '../../shell/platform'
import { registerSuggestModeController } from '../editor/registries'
import { createSuggestModeController } from './controller'

if (typeof window !== 'undefined') {
  const remove = registerSuggestModeController(createSuggestModeController({ client: platform }))
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
