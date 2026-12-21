import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { PlatformApiError } from '@nexgile/platform-client'
import { agentsProblem } from '../../cloud/agents/agents-errors'
import { settingsProblem } from '../../settings/settings-errors'
import { specsProblem } from '../../specs/specs-errors'
import { RequestError } from '../RequestError'
import { isTransientError } from '../request-toasts'

const i18n = setupI18n()
const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)

describe('web request errors', () => {
  const failure = new PlatformApiError({
    status: 503, code: 'unavailable', routeId: 'git.install',
    message: 'private server detail', requestId: 'req_123',
  })

  test('the same temporary failure is eligible for a toast across the shell', () => {
    for (const problem of [agentsProblem(failure), settingsProblem(failure), specsProblem(failure)]) {
      expect(isTransientError(problem.key)).toBe(true)
    }
  })

  test('validation and durable access messages are not transient', () => {
    for (const key of ['web.settings.invalid', 'specs.project.errors.invalidKey', 'cloud.common.notAllowed', 'web.flags.disabled']) {
      expect(isTransientError(key)).toBe(false)
    }
  })

  test('without a toast host the translated failure and its reference stay accessible', () => {
    const html = render(<RequestError problem={agentsProblem(failure)} alwaysToast />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('req_123')
    expect(html).not.toContain('private server detail')
  })

  test('a session-handled error stays silent even for the install button', () => {
    const html = render(<RequestError problem={{ key: 'web.common.unexpected', silent: true }} alwaysToast />)
    expect(html).toBe('')
  })
})
