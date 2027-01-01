/** A Git host that is a list in memory, for the tests of how repositories are looked at: what it says is known to the letter. */
import type { CheckNow, CommentNow, DeploymentNow, IssueNow, LabelledNow, NewsHost, PullNow, ReleaseNow } from '../shape.ts'

/** A host that answers from lists, as long as nothing is made to fail. */
export class MemoryHost implements NewsHost {
  readonly open = new Map<number, PullNow>()
  readonly notes: CommentNow[] = []
  readonly runs: CheckNow[] = []
  readonly tags: ReleaseNow[] = []
  readonly rollouts: DeploymentNow[] = []
  readonly tickets: IssueNow[] = []
  readonly labels: LabelledNow[] = []
  asked = 0
  /** Runs before each answer; may throw. */
  before: () => void = () => {}
  /** What happens while it answers. */
  meanwhile: (() => Promise<void>) | null = null
  private async say<T>(what: T): Promise<T> {
    this.asked++
    this.before()
    await Bun.sleep(0)
    await this.meanwhile?.()
    // what a host answers is a copy: it changes, and a look does not see that
    return structuredClone(what)
  }
  pulls = (since: Date) => this.say([...this.open.values()].filter((p) => p.state === 'open' || (p.mergedAt !== null && p.mergedAt >= since)))
  // these lists begin with the newest, as those of the real hosts do
  comments = (since: Date) => this.say(this.notes.filter((one) => one.at >= since).toReversed())
  checks = (since: Date) => this.say(this.runs.filter((one) => one.at >= since).toReversed())
  releases = (since: Date) => this.say(this.tags.filter((one) => one.at >= since).toReversed())
  deployments = (since: Date) => this.say(this.rollouts.filter((one) => one.at >= since).toReversed())
  issues = (since: Date) => this.say({ opened: this.tickets.filter((one) => one.openedAt! >= since), labelled: this.labels.filter((one) => one.at >= since) })
}
