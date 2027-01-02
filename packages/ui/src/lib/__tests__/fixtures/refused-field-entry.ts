/** Browser fixture of ../refused-field.browser.test.ts: what an app installs when it starts. */
import { installFocusAfterLock } from '../../focus-soon'
import { installRefusedField } from '../../refused-field'

installFocusAfterLock()
Object.assign(window, { over: installRefusedField() })
