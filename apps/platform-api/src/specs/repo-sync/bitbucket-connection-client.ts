/**
 * RPO-4 (#973): the client for a repository of any Bitbucket connection. Which of the two products answers there is known when
 * the connection was read, with the first call; from then on the calls that differ go to the client of that product. What
 * Git answers is the same for both (`bitbucket-host-client.ts`).
 */
import { BitbucketCloudHostClient } from './bitbucket-cloud-client.ts'
import { BitbucketHostClient, type BitbucketAccess } from './bitbucket-host-client.ts'
import { BitbucketServerHostClient } from './bitbucket-server-client.ts'

type Asked = {
  [K in keyof BitbucketHostClient]: BitbucketHostClient[K] extends (...args: infer A) => Promise<infer R> ? (...args: A) => Promise<R> : never
}

export class BitbucketConnectionClient extends BitbucketHostClient {
  private product: { access: BitbucketAccess; client: BitbucketHostClient } | null = null

  private async client(): Promise<BitbucketHostClient> {
    const access = await this.connection()
    if (this.product?.access !== access) this.product = { access, client: new (access.api.product === 'cloud' ? BitbucketCloudHostClient : BitbucketServerHostClient)(async () => access) }
    return this.product.client
  }

  /** The method as the client of the connection's product has it. */
  private of<K extends keyof BitbucketHostClient>(method: K): Asked[K] {
    const call = async (...args: unknown[]) => {
      const client = await this.client()
      return (client[method] as (...args: unknown[]) => Promise<unknown>).apply(client, args)
    }
    return call as Asked[K]
  }

  addressOf(access: BitbucketAccess, path: string): string {
    return (access.api.product === 'cloud' ? BitbucketCloudHostClient : BitbucketServerHostClient).prototype.addressOf(access, path)
  }

  addressNow = this.of('addressNow')
  assertReadable = this.of('assertReadable')
  commonCommit = this.of('commonCommit')
  commitNamed = this.of('commitNamed')
  filesBetween = this.of('filesBetween')
  lastChangeOf = this.of('lastChangeOf')
  assertCanWrite = this.of('assertCanWrite')
  createCommit = this.of('createCommit')
  createBranch = this.of('createBranch')
  firstCommit = this.of('firstCommit')
  deleteBranch = this.of('deleteBranch')
  findOpenPullRequest = this.of('findOpenPullRequest')
  openPullRequest = this.of('openPullRequest')
  updatePullRequestBody = this.of('updatePullRequestBody')
  closePullRequest = this.of('closePullRequest')
  readPullRequest = this.of('readPullRequest')
  pullRequestsOf = this.of('pullRequestsOf')
  readIssue = this.of('readIssue')
  mergedRequests = this.of('mergedRequests')
  pullRequest = this.of('pullRequest')
  headOf = this.of('headOf')
  followedRequest = this.of('followedRequest')
  followedRequests = this.of('followedRequests')
  openRequests = this.of('openRequests')
  requestToRead = this.of('requestToRead')
  commitsToRead = this.of('commitsToRead')
  filesToRead = this.of('filesToRead')
  listPullRequestFiles = this.of('listPullRequestFiles')
  assertCanReport = this.of('assertCanReport')
  setBuildStatus = this.of('setBuildStatus')
  pullRequestUrl = this.of('pullRequestUrl')
  commentsWith = this.of('commentsWith')
  createComment = this.of('createComment')
  updateComment = this.of('updateComment')
}
