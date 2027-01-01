/**
 * What the code of a team needs, as a repository or an organisation describes it (MCH-3, docs/cloud/environments.md).
 * `read.ts` makes an `EnvironmentDescription` of the files, the cloud runner builds it, and the page of environments shows it.
 *
 * Browser-safe: no Node imports.
 */
import type { SideServiceChoice, SideServiceKind } from '@nexgile/protocol/side-services'

/** The file of ours, below the folder that is described. */
export const ENVIRONMENT_FILE = '.nexgile/environment.yaml'

export const ENVIRONMENT_LIMITS = Object.freeze({
  /** Bytes of one file. */
  fileBytes: 64 * 1024,
  steps: 50,
  commandLength: 4_000,
  packages: 100,
  features: 30,
  variables: 100,
  variableLength: 32_768,
  secrets: 50,
  ports: 30,
  watch: 50,
  paths: 20,
  repositories: 5,
  /** Minutes one command may take when nothing else is said, and the most that may be said. */
  stepMinutes: 30,
  stepMinutesMax: 60,
})

/** When a build runs by itself, besides the first one and those that a person starts. */
export type RebuildWhen = 'nightly' | 'change'

/** One command: a line for the shell, or a program with its arguments. `strict`: it ends at the first command that fails. */
export type SingleCommand = { line: string; strict?: true } | { argv: string[] }

/** What one step runs: one command, or several of them beside each other. */
export type StepCommand = SingleCommand | { together: Array<{ name: string; command: SingleCommand }> }

export interface EnvironmentStep {
  /** What a person sees: the name of the step, or its command. */
  label: string
  command: StepCommand
  /** Relative to the described folder ('' is that folder itself). */
  folder: string
  minutes: number
  /** An organisation's description: the repository in which it runs (`owner/name`). The first one without it. */
  repository?: string
}

export interface EnvironmentFeature {
  id: string
  options: Record<string, string | boolean>
  /** A feature of the repository itself (`./my-feature`): its folder below the described one. */
  folder?: string
  /** The digest that `devcontainer-lock.json` names for it. */
  digest?: string
}

export interface EnvironmentPort {
  port: number
  label?: string
}

/** Databases beside the workspace (MCH-6), with what the description says of each; the rest is as usual. `fill` is relative to the described folder. */
export type EnvironmentServices = Partial<Record<SideServiceKind, Partial<Omit<SideServiceChoice, 'isOn'>>>>

export interface EnvironmentDescription {
  name?: string
  /** Debian packages. They need the rights of an administrator (MCH-5). */
  packages: string[]
  /** Those that every workspace has on, filled by the build. */
  services?: EnvironmentServices
  /** Parts of the open format that install programs with the rights of an administrator (MCH-5, features.ts). */
  features: EnvironmentFeature[]
  /** `overrideFeatureInstallOrder`: features without a version, the first one first. */
  featureOrder: string[]
  steps: EnvironmentStep[]
  check?: EnvironmentStep
  /** What every command gets, in the build and in each workspace that starts from it. */
  variables: Record<string, string>
  /** Folders before and after the ones of `PATH`. */
  pathBefore: string[]
  pathAfter: string[]
  /** Names of secrets that the build may use. Each has to be marked "also for builds" as well. */
  secrets: string[]
  rebuild: RebuildWhen[]
  /** More files whose change starts a build (`*` and `**` are allowed). */
  watch: string[]
  ports: EnvironmentPort[]
  /** An organisation's description only: what is built together, as `owner/name`. */
  repositories: string[]
}

/** What became of one field of a file. The page words `code`. */
export interface EnvironmentNote {
  file: string
  field: string
  state: 'used' | 'not_used' | 'not_understood'
  /** Why, for the last two. */
  code?: 'our_image' | 'each_start' | 'not_a_person' | 'one_machine' | 'editor' | 'unknown' | 'there_already' | 'needs_name'
  detail?: string
}

/** Why a file cannot be used. The build ends with it, before anything of it runs. */
export interface EnvironmentProblem {
  file: string
  field?: string
  line?: number
  message: string
}

export interface ReadEnvironment {
  description: EnvironmentDescription
  /** The files that were there and were read, in the order in which they count. */
  files: string[]
  notes: EnvironmentNote[]
  problems: EnvironmentProblem[]
  /** `from: none`: nothing else is read. In an organisation's description: not those of its repositories either. */
  alone: boolean
}

export function emptyDescription(): EnvironmentDescription {
  return { packages: [], features: [], featureOrder: [], steps: [], variables: {}, pathBefore: [], pathAfter: [], secrets: [], rebuild: ['nightly', 'change'], watch: [], ports: [], repositories: [] }
}
