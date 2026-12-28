/**
 * What the page "Studio for programs" gives to somebody who sets up a build server (OPN-1): the request that sends a package, with the address
 * of the organisation, the script that does all of it, and an example for each of three build servers. The files are those of
 * `packages/platform-client/build-server`, which the documents show too (docs/agents/build-server.md).
 */
import { BUILD_SERVER_FILES } from '@nexgile/platform-client/build-server'

/** In the order of the page. The first one shows at first. */
export const EXAMPLES = ['request', 'script', 'github', 'gitlab', 'azure'] as const
export type Example = (typeof EXAMPLES)[number]
export const isExample = (name: string | null): name is Example => (EXAMPLES as readonly (string | null)[]).includes(name)

/** Where the script stands in a repository: the examples call it there. */
export const SCRIPT_PATH = 'ci/send-to-studio.sh'
/** What the script reads, and each example names. */
export const VALUES = { address: 'STUDIO_URL', project: 'STUDIO_PROJECT', token: 'STUDIO_TOKEN' } as const
/** The files that somebody copies into a repository, with where each goes. */
export const FILES: Readonly<Record<Exclude<Example, 'request'>, { path: string; text: string }>> = {
  script: { path: SCRIPT_PATH, text: BUILD_SERVER_FILES['send-to-studio.sh'] },
  github: { path: '.github/workflows/studio.yml', text: BUILD_SERVER_FILES['github-actions.yml'] },
  gitlab: { path: '.gitlab-ci.yml', text: BUILD_SERVER_FILES['gitlab-ci.yml'] },
  azure: { path: 'azure-pipelines.yml', text: BUILD_SERVER_FILES['azure-pipelines.yml'] },
}

/** The OpenAPI file with the routes of Studio alone. */
export const OPENAPI_PATH = '/api/v1/openapi.json?area=studio'
/** The address that the examples call `$STUDIO` and `STUDIO_URL`. */
export const studioAddress = (origin: string, orgId: string): string => `${origin}/api/v1/orgs/${orgId}/studio`

export const requestWith = (address: string): string => `STUDIO="${address}"
tar -czf refunds.tar.gz -C agents/refunds .
curl -X POST "$STUDIO/projects/$ID/package" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Idempotency-Key: build-4711" \\
  -F package=@refunds.tar.gz
`

/** What Studio answers, as far as a build needs it. */
export const ANSWER = `201
{
  "version": 13,
  "check": { "warnings": 0, "findings": [] },
  "tests": { "state": "started" }
}`
