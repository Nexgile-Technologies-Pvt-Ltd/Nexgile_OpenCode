/**
 * The workbench of an agent (TOL-4, docs/agents/workbench.md): a computer of its own with a shell and a folder, in a sealed box with a kernel of its own.
 * A step of the kind `workbench` has one, and an agent can have one as a tool in any step of the kind `agent`. Both say here what it is like.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { IdSchema, noneTwice, RoleSchema } from './text.ts'
import { AnswerClockSchema, AnswerTimeSchema, DurationSchema, giveUpAfterDeadline, TemplateSchema } from './values.ts'
import { SiteSchema } from './web.ts'

/** What is on it beside a shell and the usual tools. Each is an image that we build. */
export const WORKBENCH_IMAGES = ['general', 'python', 'node', 'java'] as const
export type WorkbenchImage = (typeof WORKBENCH_IMAGES)[number]

/** Where packages of others come from: one kind for each way to write their names. */
export const PACKAGES_FROM = ['npm', 'pypi', 'maven'] as const
export type PackagesFrom = (typeof PACKAGES_FROM)[number]

const NPM = /^(?:\*|@[a-z0-9~-][a-z0-9._~-]*\/(?:\*|[a-z0-9~-][a-z0-9._~-]*)|[a-z0-9~-][a-z0-9._~-]*)$/
const PYPI = /^(?:\*|[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?(?:\[[A-Za-z0-9][A-Za-z0-9._, -]*\])?)$/
const MAVEN = /^(?:\*|[A-Za-z0-9_][A-Za-z0-9_.-]*:(?:\*|[A-Za-z0-9_][A-Za-z0-9_.-]*))$/
/** How a package is named, for each kind of them. `*` is every one that the area allows. */
export const PACKAGE_NAMES: Readonly<Record<PackagesFrom, { pattern: RegExp; example: string; wide: string }>> = {
  npm: { pattern: NPM, example: 'typescript', wide: '@acme/*' },
  pypi: { pattern: PYPI, example: 'pandas', wide: '*' },
  maven: { pattern: MAVEN, example: 'org.apache.commons:commons-lang3', wide: 'org.apache.commons:*' },
}
/** What is wrong with the name of a package, or null. */
export function packageNameProblem(from: PackagesFrom, name: string): string | null {
  const { pattern, example, wide } = PACKAGE_NAMES[from]
  if (pattern.test(name)) return null
  if (/\s|[=<>~^]|.@/.test(name)) return `Write only the name of the package, such as "${example}". Which version is taken, the agent says or a file of the project. The record holds what was loaded.`
  return `A package of ${from} is written as "${example}"${wide === '*' ? '' : `, or "${wide}" for all of them`}. "*" is every package that the area allows.`
}
const packagesFrom = (from: PackagesFrom, about: string) =>
  z
    .array(
      z.string().max(PACKAGE_LIMITS.nameOfPackage).superRefine((name, ctx) => {
        const problem = packageNameProblem(from, name)
        if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
      }).meta({ pattern: PACKAGE_NAMES[from].pattern.source }),
    )
    .min(1)
    .max(PACKAGE_LIMITS.packagesOfWorkbench)
    .superRefine(noneTwice)
    .describe(about)
    .optional()

const NetworkOfWorkbenchSchema = z
  .strictObject({
    connection: IdSchema.describe('A connection of the kind "web" in connections.yaml. The settings of the area say there what programs may reach, and from where packages come.'),
    sites: z
      .array(SiteSchema)
      .min(1)
      .max(PACKAGE_LIMITS.sitesOfWorkbench)
      .superRefine(noneTwice)
      .describe('What the commands may reach by https, when the area allows it too: ["files.example.com"]. "*.example.com" is everything below it. A command can also send something there, so the agent needs "mode: act".')
      .optional(),
    packages: z
      .strictObject({
        npm: packagesFrom('npm', 'Packages for Node: ["typescript", "@acme/*"].'),
        pypi: packagesFrom('pypi', 'Packages for Python: ["pandas"].'),
        maven: packagesFrom('maven', 'Packages for Java, with their group: ["org.apache.commons:commons-lang3"].'),
      })
      .refine((value) => Object.keys(value).length > 0, 'Name at least one of "npm", "pypi" and "maven", or leave "packages" out.')
      .describe('What may be installed beside the image, by its name. What such a package needs itself comes with it. "*" is every package that the area allows.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.sites === undefined && value.packages === undefined) ctx.addIssue({ code: 'custom', message: 'Say what it may reach: "sites", "packages", or both. Without "network", it reaches nothing.' })
  })

/** What lies in /work when the work begins, and where what the agent makes of it goes (TOL-5, docs/agents/repositories.md). */
const RepositoryOfWorkbenchSchema = z.strictObject({
  connection: IdSchema.describe('A connection of the kind "git" in connections.yaml. The settings of the area say there which server it is, which repositories agents may work in, and how their branches begin.'),
  repository: TemplateSchema.describe('The name of the repository, as the server has it: "acme/shop". It can come from the run: "${input.repository}". A list there gives several.'),
  from: TemplateSchema.describe('The branch from which the agent begins, and into which its pull request goes. The main branch of the repository when nothing is written, or when the run has no value for it.').optional(),
  branch: TemplateSchema.describe('How the branch of the agent is called: "agent/issue-${input.number}". It begins as the area says. When nothing is written, the agent finds a name.').optional(),
})
export type RepositoryOfWorkbench = z.infer<typeof RepositoryOfWorkbenchSchema>
const ChecksOfWorkbenchSchema = z.strictObject({
  within: DurationSchema.describe('How long the agent waits for the checks of one push: "2h". The workbench is closed meanwhile and costs nothing. After it, the agent hears that nobody has answered.'),
  tries: z.int().min(1).max(PACKAGE_LIMITS.triesOfChecks).describe('How often the agent may repair what a red check has found, and push again. After it, a push is refused, and a person goes on. 3 when nothing is written.').optional(),
})
/** How often red checks are repaired, and how long the agent waits for them, where the package says nothing. */
export const USUAL_TRIES_OF_CHECKS = 3
export const USUAL_WAIT_FOR_CHECKS = '2h'

/** The most of one workbench, where the package says nothing. */
export const USUAL_WORKBENCH = { commands: 200, command_seconds: 600, processors: 2, memory_mb: 2_048, disk_mb: 1_024 } as const

export const WorkbenchSchema = z
  .strictObject({
    image: z.enum(WORKBENCH_IMAGES).describe('What is installed on it: "general" has a shell with the usual tools, git, unzip and jq. "python", "node" and "java" have the language and its tools beside them.'),
    network: NetworkOfWorkbenchSchema.describe('What it may reach. Without it, nothing: the box has no way out.').optional(),
    repositories: z
      .array(RepositoryOfWorkbenchSchema)
      .min(1)
      .max(PACKAGE_LIMITS.repositoriesOfWorkbench)
      .describe('Git repositories that lie in /work when the agent begins, each in a folder with its name. The agent works on a branch of its own. A push and a pull request are actions of the business map, with their limits and approvals, and the key of the server is never on the workbench.')
      .optional(),
    checks: ChecksOfWorkbenchSchema.describe('What happens after a push while the server tests it: how long the agent waits, and how often it repairs. "2h" and 3 when nothing is written.').optional(),
    commands: z.int().min(1).max(PACKAGE_LIMITS.commandsOfWorkbench).describe(`The most commands of one step. ${USUAL_WORKBENCH.commands} when nothing is written.`).optional(),
    command_seconds: z.int().min(1).max(PACKAGE_LIMITS.commandSeconds).describe(`The longest time of one command. One that needs longer is ended, and the agent hears it. ${USUAL_WORKBENCH.command_seconds} when nothing is written.`).optional(),
    processors: z.int().min(1).max(PACKAGE_LIMITS.workbenchProcessors).describe(`${USUAL_WORKBENCH.processors} when nothing is written.`).optional(),
    memory_mb: z.int().min(PACKAGE_LIMITS.workbenchLeastMb).max(PACKAGE_LIMITS.workbenchMemoryMb).describe(`The most memory of everything that runs on it together, in MB. ${USUAL_WORKBENCH.memory_mb} when nothing is written.`).optional(),
    disk_mb: z.int().min(PACKAGE_LIMITS.workbenchLeastMb).max(PACKAGE_LIMITS.workbenchDiskMb).describe(`The most that its folder /work holds, in MB. ${USUAL_WORKBENCH.disk_mb} when nothing is written.`).optional(),
    keep: DurationSchema.describe('How long the folder /work stays with the case after the step: "14d". Until then people can open it there. After it, it is deleted. What the agent hands out stays with the case as every other file.'),
    ask: z
      .strictObject({
        to: RoleSchema.describe('Who is asked: "role:platform-team".'),
        deadline: AnswerTimeSchema.describe('After this time the stand-in is asked too.'),
        stand_in: RoleSchema.describe('Who is asked when nobody answered before the deadline.').optional(),
        give_up: AnswerTimeSchema.describe('After this time the agent goes on without the package. Twice the deadline when nothing is written.').optional(),
        clock: AnswerClockSchema.optional(),
      })
      .superRefine(giveUpAfterDeadline)
      .describe('Who says yes when the agent needs a package that is not named here, for this run only. The area has to allow it too. They can also take over the workbench. Without it, nobody is asked, and such a package is refused.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.checks && !value.repositories) ctx.addIssue({ code: 'custom', message: 'A server checks what is pushed to a repository, and this workbench has none. Name "repositories" too, or take this out.', path: ['checks'] })
    if (value.ask && !value.network?.packages) ctx.addIssue({ code: 'custom', message: 'People are asked about packages that are not named, and this workbench loads none at all. Name "packages" in "network" too, or take this out.', path: ['ask'] })
  })
export type Workbench = z.infer<typeof WorkbenchSchema>
export type NetworkOfWorkbench = NonNullable<Workbench['network']>
