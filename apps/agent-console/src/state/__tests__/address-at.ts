/** An address bar for a test, which begins at this path of the Console. */
import { Address } from '../address.ts'

export const addressAt = (path: string) => {
  const goes = (state: unknown, _: string, url?: string): void => {
    window.history.state = state
    if (url !== undefined) window.location = new URL(url, 'https://tools.example.com')
  }
  const window = {
    location: new URL(`https://tools.example.com/agents/${path}`),
    history: { state: null as unknown, pushState: goes, replaceState: goes },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  return new Address({ base: '/agents/', window: window as never })
}
