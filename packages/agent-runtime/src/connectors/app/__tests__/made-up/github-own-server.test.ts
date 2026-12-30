/** GitHub Enterprise Server: everything that holds for github.com holds for a server of the company too, and what a version does not have it says. */
import { afterAll } from 'bun:test'
import { running } from './github-world.ts'

running.on = 'github_enterprise_server'
afterAll(() => { running.on = 'github' })
// each of them once more, against the server: Bun takes a file with another query as another file
await import('./github.test.ts?own')
await import('./github-branches.test.ts?own')
await import('./github-discussions.test.ts?own')
await import('./github-guard.test.ts?own')
await import('./github-projects.test.ts?own')
await import('./github-pulls.test.ts?own')
await import('./github-releases.test.ts?own')
await import('./github-repositories.test.ts?own')
await import('./github-runs.test.ts?own')
await import('./github-starts.test.ts?own')
