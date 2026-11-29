/** Whether this tab has focus, from the document and its focus and blur events (WEB-01). */
import type { WebHostMethods } from './types'

export const focusMethods: WebHostMethods = ({ env }) => ({
  getWindowFocusState: async () => env.hasFocus(),
  onWindowFocusChange: callback => {
    const onFocus = () => callback(true)
    const onBlur = () => callback(false)
    env.addEventListener('focus', onFocus)
    env.addEventListener('blur', onBlur)
    return () => {
      env.removeEventListener('focus', onFocus)
      env.removeEventListener('blur', onBlur)
    }
  },
})
