/** What a package is read for (STU-2, STU-3, STU-7, STU-12). Pure: it runs on a thread (`worker.ts`), in a process (`child.ts`), or at once for a small text (`index.ts`). */
import { bytesOfWords, type FileProblem } from '@nexgile/agent-spec/files'
import type { Decision, JoinedPackage, Single, Words } from '@nexgile/agent-spec/merge'
import { newlyNamed, type NewlyNamed } from '@nexgile/agent-spec/notes'
import { packPackage } from '@nexgile/agent-spec/release'
import { saveAsFile, type SavedAsFile, type SaveAsFileTask } from '../projects/as-file.ts'
import type { PartSays } from '../agents/parts.ts'
import type { AgentSays } from '../agents/says.ts'
import { propose, type Proposed, type ProposeTask } from '../assistant/propose.ts'
import { keepApprovals, type KeepApprovalsTask } from '../programs/keep-approvals.ts'
import { isSound, receive, type Received, type ReceiveTask } from '../programs/receive.ts'
import { templateWords } from '../assistant/template-words.ts'
import { lookBeforeGiving, type LookedForOthers, type LookForOthersTask } from '../given/check.ts'
import { readValuesTable, type ReadValuesTable } from '../registry/values-table.ts'
import { shelve, type Shelved, type ShelveTask } from '../store/shelve.ts'
import { differencesOf, saidIn, type Differences, type DifferencesTask, type SaidTask } from '../promotions/said.ts'
import { keepSingles, putSingle, readSingles, settingsOf, type FoundSettings, type KeepSinglesTask, type KeptSingles, type PutSingleTask, type SettingsTask, type SingleSaid, type SinglesTask } from '../ways/reading.ts'
import { letRead, type LetRead, type LetReadTask } from '../texts/let-read.ts'
import { shelveTable, tableEffect, takeTable, type FoundEffect, type ShelvedTable, type ShelveTableTask, type TableEffectTask, type TakenTable, type TakeTableTask } from '../decision-tables/reading.ts'
import { compareVersions, type Compared, type ComparisonTask } from '../comparison/compare.ts'
import { mapEffect, takeFromMap, type MapEffect, type MapEffectTask, type TakenFromMap, type TakeFromMapTask } from '../company-map/reading.ts'
import { readLight } from './light.ts'

export type Texts = Array<[path: string, content: string]>

export type ReadingTask =
  /** Why nobody could read these files. */
  | { task: 'problems'; files: Texts }
  /** What each of these files says; null for one that nobody can read. */
  | { task: 'values'; files: Texts }
  /** What the list of agents says about each of these files of agents; null for one that nobody can read (#1770). */
  | { task: 'agents'; files: Texts }
  /** What each of these workflows, reads and actions says about the agents that it uses, or that use it; null for one that nobody can read (BLD-3). */
  | { task: 'parts'; files: Texts }
  /** The rows of a file with notes about agents (BLD-3). */
  | { task: 'valuesTable'; content: Uint8Array }
  /** What each of these templates needs, in words for the assistant; null for a file that is none (FIL-4). */
  | { task: 'templates'; files: Texts }
  /** Two changes of the same files in one. */
  | { task: 'join'; base: Texts; theirs: Texts; mine: Texts; prefer?: Words | readonly Decision[] }
  /** What is different between two versions (STU-7). */
  | ({ task: 'compare' } & ComparisonTask)
  /** One archive with all files, without a signature (STU-12). Null when the package cannot be packed. */
  | { task: 'pack'; files: Texts }
  /** One file with everything of a project, for a person (FLW-8). */
  | ({ task: 'asFile' } & SaveAsFileTask)
  /** What the assistant proposed, over the newest version and checked (STU-3). */
  | ({ task: 'propose' } & ProposeTask)
  /** What somebody puts in the app store: checked, and without what must not be in it (#1775). */
  | ({ task: 'shelve' } & ShelveTask)
  /** What somebody wants to give to other organisations: why it stays here, or what the person who reads it next should look at (LIB-4). */
  | ({ task: 'lookBeforeGiving' } & LookForOthersTask)
  /** A package that a program sends whole (OPN-1): unpacked and checked. */
  | ({ task: 'receive' } & ReceiveTask)
  /** Whether the check of a whole package finds no mistake in these files. What waits for a person is none. */
  | { task: 'isSound'; files: Texts }
  /** The people whom notes name now and did not name before (FLW-8). */
  | { task: 'named'; before: Texts; after: Texts }
  /** The approvals that stay with a package that a program sends (OPN-1). */
  | ({ task: 'keepApprovals' } & KeepApprovalsTask)
  /** Agents that read a skill from now on (#1771). */
  | ({ task: 'letRead' } & LetReadTask)
  /** A decision table on its way into the library, and into a project (FLW-4). */
  | ({ task: 'shelveTable' } & ShelveTableTask)
  | ({ task: 'takeTable' } & TakeTableTask)
  /** What a version of such a table would change in a project. */
  | ({ task: 'tableEffect' } & TableEffectTask)
  /** The files of a project with entries of the company map (CMP-5), and what they would change there. */
  | ({ task: 'takeFromMap' } & TakeFromMapTask)
  | ({ task: 'mapEffect' } & MapEffectTask)
  /** What stands at some places of files, what can be a value of a step, and files with other values at such places (BLD-9). */
  | ({ task: 'singles' } & SinglesTask)
  | ({ task: 'settings' } & SettingsTask)
  | ({ task: 'putSingle' } & PutSingleTask)
  | ({ task: 'keepSingles' } & KeepSinglesTask)
  /** What two contents of a file say differently, and what others say there (BLD-9). */
  | ({ task: 'differences' } & DifferencesTask)
  | ({ task: 'said' } & SaidTask)

export type ReadingResult<T extends ReadingTask> = T extends { task: 'problems' }
  ? FileProblem[]
  : T extends { task: 'values' }
    ? unknown[]
    : T extends { task: 'join' }
      ? JoinedPackage
      : T extends { task: 'pack' }
        ? Uint8Array | null
        : T extends { task: 'asFile' }
          ? SavedAsFile
        : T extends { task: 'receive' }
          ? Received
        : T extends { task: 'isSound' }
          ? boolean
        : T extends { task: 'keepApprovals' }
          ? Texts
        : T extends { task: 'propose' }
          ? Proposed
          : T extends { task: 'shelve' }
            ? Shelved
            : T extends { task: 'lookBeforeGiving' }
            ? LookedForOthers
            : T extends { task: 'agents' }
              ? Array<AgentSays | null>
              : T extends { task: 'parts' }
              ? Array<PartSays | null>
              : T extends { task: 'valuesTable' }
              ? ReadValuesTable
              : T extends { task: 'templates' }
              ? Array<string | null>
              : T extends { task: 'named' }
                ? NewlyNamed[]
                : T extends { task: 'letRead' }
                  ? LetRead
                  : T extends { task: 'shelveTable' }
                    ? ShelvedTable
                    : T extends { task: 'takeTable' }
                      ? TakenTable
                      : T extends { task: 'tableEffect' }
                        ? FoundEffect
                        : T extends { task: 'singles' }
                          ? SingleSaid[][]
                          : T extends { task: 'settings' }
                            ? FoundSettings
                            : T extends { task: 'putSingle' }
                              ? string | null
                              : T extends { task: 'keepSingles' }
                                ? KeptSingles[]
                                : T extends { task: 'differences' }
                                  ? Differences
                                  : T extends { task: 'said' }
                                    ? Array<Array<Single | undefined>>
                                    : T extends { task: 'takeFromMap' }
                                      ? TakenFromMap
                                      : T extends { task: 'mapEffect' }
                                        ? Promise<MapEffect>
                                        : Compared

export function runReading<T extends ReadingTask>(task: T): ReadingResult<T>
export function runReading(task: ReadingTask): FileProblem[] | unknown[] | JoinedPackage | Compared | Uint8Array | SavedAsFile | Received | Proposed | Shelved | LookedForOthers | NewlyNamed[] | LetRead | ShelvedTable | TakenTable | FoundEffect | ReadValuesTable | Texts | null | SingleSaid[][] | FoundSettings | string | null | KeptSingles[] | Differences | Array<Array<Single | undefined>> | TakenFromMap | boolean | Promise<MapEffect> {
  switch (task.task) {
    case 'problems':
    case 'values':
    case 'agents':
    case 'parts':
    case 'join':
      return readLight(task)
    case 'valuesTable':
      return readValuesTable(task.content)
    case 'templates':
      return templateWords(task.files)
    case 'compare':
      return compareVersions(task)
    case 'pack': {
      const packed = packPackage(new Map(task.files.map(([path, content]) => [path, bytesOfWords(content)])))
      return packed.ok ? packed.archive : null
    }
    case 'asFile':
      return saveAsFile(task)
    case 'propose':
      return propose(task)
    case 'shelve':
      return shelve(task)
    case 'lookBeforeGiving':
      return lookBeforeGiving(task)
    case 'receive':
      return receive(task)
    case 'isSound':
      return isSound(task.files)
    case 'named': {
      const filesOf = (texts: Texts) => new Map(texts.map(([path, content]) => [path, bytesOfWords(content)]))
      return newlyNamed(filesOf(task.before), filesOf(task.after))
    }
    case 'keepApprovals':
      return keepApprovals(task)
    case 'letRead':
      return letRead(task)
    case 'shelveTable':
      return shelveTable(task)
    case 'takeTable':
      return takeTable(task)
    case 'tableEffect':
      return tableEffect(task)
    case 'singles':
      return readSingles(task)
    case 'settings':
      return settingsOf(task)
    case 'putSingle':
      return putSingle(task)
    case 'keepSingles':
      return keepSingles(task)
    case 'differences':
      return differencesOf(task)
    case 'said':
      return saidIn(task)
    case 'takeFromMap':
      return takeFromMap(task)
    case 'mapEffect':
      return mapEffect(task)
  }
}
