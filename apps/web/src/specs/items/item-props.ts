/** What an item is drawn from (`ItemScreen.tsx`), read and saved by `WorkItemContent.tsx`. */
import type { SpecProjectDetail, WorkItemComment, WorkItemDetail, WorkItemEvent, WorkItemPhase, WorkItemStatusList } from '@nexgile/platform-client'
import type { WorkItemProblem } from './errors'
import type { ItemKeyChoice } from './ItemKeyChoices'
import type { ItemChange } from './model'

export interface Person {
  userId: string
  displayName: string | null
}

export interface ItemViewProps {
  orgSlug: string
  project: Pick<SpecProjectDetail, 'key' | 'allowed'>
  item: WorkItemDetail
  events: readonly WorkItemEvent[]
  comments: readonly WorkItemComment[]
  people: readonly Person[]
  /** Who can be given the item (all `people` without it). */
  assignees?: readonly Person[]
  /** The signed-in person (Assign to me). */
  me: string
  now: number
  saving?: boolean
  problem?: WorkItemProblem | null
  /** `version` when the change is to a text that was open while the page read itself again; `saved` is called once the change is stored, also when that took a Retry or "Reload and apply". */
  onChange(change: ItemChange, version?: number, saved?: () => void): void
  onRetry(): void
  onReloadAndApply(): void
  /** Gives up what was not stored; without it there is nothing to give up. */
  onDiscard?: (() => void) | undefined
  onCancel(children: boolean): void
  onRestore(): void
  /** `done` of this and of the next ones: it is stored, so what was typed may go (it stays when it was refused). */
  onAddDependency(key: string, done: () => void): void
  onRemoveDependency(key: string): void
  /** The items that a field for a key offers while it is written (`ItemKeyChoices`). */
  findItems(words: string): Promise<readonly ItemKeyChoice[]>
  onAddLink(url: string, done: () => void): void
  /** WI-7: link an `https` address outside Nexgile, with an optional title. */
  onAddExternalLink(url: string, title: string | null, done: () => void): void
  /** Unlink a pull request (SPC-10's link route; its mentions never link it again) or an external address. */
  onUnlink(linkId: string): void
  onComment(body: string, done: () => void): void
  /** JSY-2.2: tries again to send to the ticket what Jira refused. */
  onRetryTicket?: () => void
  /** Whether anything is sent to tickets at all (the switch `specs.tracker_sending`). */
  ticketsSent?: boolean
  /** WI-4: the project's statuses (its own, or the built-in ones while it has none or until they are read). */
  statuses?: WorkItemStatusList | null
  /** SPC-11: the project's phases in their order (none until they are read). */
  phases?: readonly Pick<WorkItemPhase, 'id' | 'name'>[]
}
