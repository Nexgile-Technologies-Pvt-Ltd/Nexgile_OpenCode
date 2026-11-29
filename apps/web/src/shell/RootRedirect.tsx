/**
 * `/`: until sign-in exists (WEB-03 sends a signed-in person to their organisation's agents), the
 * development build opens the development runner and a production build the sign-in page.
 */
import { useEffect } from 'react'
import { DEV_RUNNER_PATH } from '../../build/dev-proxy'
import { LoadingScreen } from './LoadingScreen'
import { navigateShell } from './router'

export default function RootRedirect() {
  useEffect(() => {
    navigateShell(`${import.meta.env.DEV ? DEV_RUNNER_PATH : '/sign-in'}${window.location.search}${window.location.hash}`, { replace: true })
  }, [])
  return <LoadingScreen />
}
