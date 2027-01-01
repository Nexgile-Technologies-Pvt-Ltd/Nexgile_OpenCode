/** An address bar for a test, which begins at this path of the Console. */
import { Address } from '../address.ts'

export const addressAt = (path: string) => {
  const window = {
    location: new URL(`https://tools.example.com/agents/${path}`) as unknown as Location,
    history: {
      pushState: (_: unknown, __: string, url: string) => void (window.location = new URL(url, 'https://tools.example.com') as unknown as Location),
      replaceState: (_: unknown, __: string, url: string) => void (window.location = new URL(url, 'https://tools.example.com') as unknown as Location),
    } as unknown as History,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  return new Address({ base: '/agents/', window: window as never })
}
