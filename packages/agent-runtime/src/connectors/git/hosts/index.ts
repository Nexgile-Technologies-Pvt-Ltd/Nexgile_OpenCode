import type { GitServer } from '../settings.ts'
import { azureDevOps } from './azure-devops.ts'
import { bitbucketServer } from './bitbucket-server.ts'
import { bitbucket } from './bitbucket.ts'
import { github } from './github.ts'
import { gitlab } from './gitlab.ts'
import type { Host } from './host.ts'

/** Those with pull requests, checks and comments. Of any other server only its repositories are known, by Git itself. */
export const HOSTS: Readonly<Record<GitServer, Host | null>> = { github, gitlab, bitbucket, bitbucket_server: bitbucketServer, azure_devops: azureDevOps, other: null }
export { Api } from './api.ts'
export { CHECK_STATES, type CheckOfServer, type CommentOfServer, type Host, type IssueOfServer, PULL_REQUEST_STATES, type PullRequest } from './host.ts'
