/**
 * Azure DevOps publishes no description of its REST API in OpenAPI's form outside of GitHub, but a library for Node.js whose types are made from it
 * (`azure-devops-node-api`). Here they become such a description, for the addresses that we ask (`ADDRESSES`), so that `scripts/real-apis.ts` can hold
 * the made-up Azure DevOps against it as it does for the other hosts (#2305).
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Description, Schema } from './real-apis.ts'
import { described, LibraryTypes, type Address } from './real-types.ts'

const GIT = '/_apis/git/repositories/{repositoryId}'
const REQUEST = `${GIT}/pullRequests/{pullRequestId}`
const ADDRESSES: readonly Address[] = [
  ['get', '/_apis/connectionData', 'Locations.ConnectionData'],
  ['get', '/_apis/projects', 'Core.TeamProjectReference[]'],
  ['get', '/_apis/projects/{projectId}', 'Core.TeamProject'],
  ['get', '/_apis/git/repositories', 'Git.GitRepository[]'],
  ['get', GIT, 'Git.GitRepository'],
  ['get', `${GIT}/commits`, 'Git.GitCommitRef[]'],
  ['get', `${GIT}/commits/{commitId}`, 'Git.GitCommit'],
  ['get', `${GIT}/commits/{commitId}/statuses`, 'Git.GitStatus[]'],
  ['post', `${GIT}/commits/{commitId}/statuses`, 'Git.GitStatus', 'Git.GitStatus'],
  ['get', `${GIT}/diffs/commits`, 'Git.GitCommitDiffs'],
  ['get', `${GIT}/refs`, 'Git.GitRef[]'],
  ['get', `${GIT}/trees/{sha}`, 'Git.GitTreeRef'],
  ['post', `${GIT}/pushes`, 'Git.GitPush', 'Git.GitPush'],
  ['post', `${GIT}/pullrequestquery`, 'Git.GitPullRequestQuery', 'Git.GitPullRequestQuery'],
  ['get', `${GIT}/pullRequests`, 'Git.GitPullRequest[]'],
  ['post', `${GIT}/pullRequests`, 'Git.GitPullRequest', 'Git.GitPullRequest'],
  ['get', REQUEST, 'Git.GitPullRequest'],
  ['patch', REQUEST, 'Git.GitPullRequest', 'Git.GitPullRequest'],
  ['get', `${REQUEST}/commits`, 'Git.GitCommitRef[]'],
  ['get', `${REQUEST}/iterations`, 'Git.GitPullRequestIteration[]'],
  ['get', `${REQUEST}/iterations/{iterationId}/changes`, 'Git.GitPullRequestIterationChanges'],
  ['get', `${REQUEST}/labels`, 'Core.WebApiTagDefinition[]'],
  ['put', `${REQUEST}/reviewers/{reviewerId}`, 'Git.IdentityRefWithVote', 'Git.IdentityRefWithVote'],
  ['get', `${REQUEST}/statuses`, 'Git.GitPullRequestStatus[]'],
  ['post', `${REQUEST}/statuses`, 'Git.GitPullRequestStatus', 'Git.GitPullRequestStatus'],
  ['get', `${REQUEST}/threads`, 'Git.GitPullRequestCommentThread[]'],
  ['post', `${REQUEST}/threads`, 'Git.GitPullRequestCommentThread', 'Git.GitPullRequestCommentThread'],
  ['patch', `${REQUEST}/threads/{threadId}`, 'Git.GitPullRequestCommentThread', 'Git.GitPullRequestCommentThread'],
  ['post', `${REQUEST}/threads/{threadId}/comments`, 'Git.Comment', 'Git.Comment'],
  ['patch', `${REQUEST}/threads/{threadId}/comments/{commentId}`, 'Git.Comment', 'Git.Comment'],
  ['get', '/_apis/git/policy/configurations', 'Policy.PolicyConfiguration[]'],
  ['get', '/_apis/policy/configurations', 'Policy.PolicyConfiguration[]'],
  ['get', '/_apis/policy/evaluations', 'Policy.PolicyEvaluationRecord[]'],
  ['get', '/_apis/build/builds', 'Build.Build[]'],
  ['get', '/_apis/build/builds/{buildId}', 'Build.Build'],
  ['get', '/_apis/build/builds/{buildId}/timeline', 'Build.Timeline'],
  ['get', '/_apis/pipelines/environments', 'TaskAgent.EnvironmentInstance[]'],
  ['get', '/_apis/pipelines/environments/{environmentId}/environmentdeploymentrecords', 'TaskAgent.EnvironmentDeploymentExecutionRecord[]'],
  ['get', '/_apis/test/runs', 'Test.TestRun[]'],
  ['get', '/_apis/test/runs/{runId}/results', 'Test.TestCaseResult[]'],
  ['get', '/_apis/wit/classificationnodes', 'WorkItemTracking.WorkItemClassificationNode[]'],
  ['get', '/_apis/wit/fields', 'WorkItemTracking.WorkItemField2[]'],
  ['get', '/_apis/wit/workitemrelationtypes', 'WorkItemTracking.WorkItemRelationType[]'],
  ['get', '/_apis/wit/workitemtypes', 'WorkItemTracking.WorkItemType[]'],
  ['get', '/_apis/wit/workitemtypes/{type}/fields', 'WorkItemTracking.WorkItemTypeFieldWithReferences[]'],
  ['get', '/_apis/wit/workitemtypes/{type}/states', 'WorkItemTracking.WorkItemStateColor[]'],
  ['get', '/_apis/wit/workitemtypecategories', 'WorkItemTracking.WorkItemTypeCategory[]'],
  ['post', '/_apis/wit/wiql', 'WorkItemTracking.WorkItemQueryResult', 'WorkItemTracking.Wiql'],
  ['post', '/_apis/wit/workitemsbatch', 'WorkItemTracking.WorkItem[]', 'WorkItemTracking.WorkItemBatchGetRequest'],
  ['get', '/_apis/wit/workitems/{id}', 'WorkItemTracking.WorkItem'],
  ['patch', '/_apis/wit/workitems/{id}', 'WorkItemTracking.WorkItem'],
  ['post', '/_apis/wit/workitems/{type}', 'WorkItemTracking.WorkItem'],
  ['get', '/_apis/wit/workitems/{id}/comments', 'WorkItemTracking.CommentList'],
  ['get', '/_apis/wit/workitems/{id}/updates', 'WorkItemTracking.WorkItemUpdate[]'],
  // the library has no type for what comes here, or a file comes
  ...['/_apis/hooks/subscriptions', '/_apis/security/permissionevaluationbatch', `${GIT}/blobs`, `${REQUEST}/threads/{threadId}/comments/{commentId}/likes`, `${GIT}/refs`].map((path) => ['post', path, ''] as const),
  ...['/_apis/hooks/subscriptions', '/_apis/hooks/subscriptions/{id}', '/_apis/build/builds/{buildId}/logs/{logId}', `${GIT}/blobs/{sha}`, `${GIT}/items`, '/_apis/wit/attachments/{id}', '/_apis/userentitlements/{id}', '/_apis/serviceprincipalentitlements/{id}', '/_apis/wit/workitemtypes/{type}/fields/{field}'].map((path) => ['get', path, ''] as const),
  ['delete', '/_apis/hooks/subscriptions/{id}', ''],
]

/** `folder`: the library. */
export function describeAzure(folder: string): Description {
  const fileOf = new Map(['interfaces/common', 'interfaces'].flatMap((place) => readdirSync(join(folder, place)).filter((name) => name.endsWith('Interfaces.d.ts'))
    .map((name) => [name.replace('Interfaces.d.ts', ''), join(folder, place, name)] as const)))
  const types = new LibraryTypes([...fileOf.values()])
  const schemaOf = (name: string): Schema => types.exported(fileOf.get(name.split('.')[0]!)!, name.split('.')[1]!)
  const listOf = (items: Schema): Schema => ({ type: 'object', properties: { count: { type: 'integer' }, value: { type: 'array', items }, continuationToken: {} } })
  // Azure takes `pullRequests` and `pullrequests` alike
  return described(types, ADDRESSES.map(([method, path, ...rest]) => [method, path.toLowerCase(), ...rest] as const), schemaOf, listOf)
}
