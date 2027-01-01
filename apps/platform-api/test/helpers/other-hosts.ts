/** Each Git host beside GitHub that Specs and Studio support, as its fake with a real repository, and how somebody merges and closes a pull request there. */
import { expect } from 'bun:test'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, gitlabUnderTest, type HostUnderTest } from './host-clients.ts'

export interface OtherHost {
  h: HostUnderTest
  merge(number: number, squash?: boolean): void | Promise<void>
  close(number: number): void | Promise<void>
}
export const OTHER_HOSTS: Record<string, () => Promise<OtherHost>> = {
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { h, merge: h.merge, close: h.close }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.complete(number, { squash })).toBe(true), close: (number) => h.repository.abandon(number) }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.merge(number, { squash })).toBe(true), close: (number) => h.repository.decline(number) }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.merge(number, { squash })).toBe(true), close: (number) => h.repository.decline(number) }
  },
}
