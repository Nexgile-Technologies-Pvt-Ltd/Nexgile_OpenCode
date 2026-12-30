/**
 * PAS-1: work that is counted and not told, as far as its title and its files say it without an agent: versions that a robot
 * raised, formatting, a typing mistake, merges that only join branches, commits without a change. Pure.
 *
 * A title that could mean more is left to the agent, which has the same words for what it leaves out.
 */
import type { PastWorkLeftOut } from '@nexgile/platform-client'
import { oneLine } from './sources.ts'

/** Files that only say which versions a program is built with. */
const VERSION_FILE = /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.(?:json|lock)|Gemfile(?:\.lock)?|\w+\.gemspec|requirements[\w.-]*\.txt|poetry\.lock|uv\.lock|Pipfile(?:\.lock)?|pyproject\.toml|setup\.(?:py|cfg)|go\.(?:mod|sum)|Cargo\.(?:toml|lock)|pom\.xml|build\.gradle(?:\.kts)?|gradle\.properties|libs\.versions\.toml|gradle-wrapper\.(?:properties|jar)|packages\.(?:config|lock\.json)|Directory\.Packages\.props|[\w.-]+\.(?:csproj|fsproj|vbproj)|Chart\.(?:yaml|lock)|Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|\.github\/workflows\/[\w.-]+|\.gitlab-ci\.yml|\.tool-versions|\.nvmrc|mix\.(?:exs|lock)|pubspec\.(?:yaml|lock)|Podfile(?:\.lock)?|version(?:\.\w+)?|VERSION|CHANGELOG(?:\.\w+)?)$/i

/** What the programs that raise versions write (Dependabot, Renovate and their like), and the commit of a release. */
const ROBOT = [
  /^(?:\w+(?:\([^)]*\))?!?:\s*)?bump (?:the )?\S+.* (?:from \S+ to \S+|group\b.*|updates?)/i,
  /^(?:\w+(?:\([^)]*\))?!?:\s*)?(?:update|pin|lock) (?:dependency \S+(?: to \S+)?$|(?:all )?(?:non-major )?dependencies\b|\S+ (?:docker (?:tag|digest)|action|digest|orb|monorepo|packages)\b)/i,
  /^(?:\w+(?:\([^)]*\))?!?:\s*)?lock file maintenance$/i,
  /^\[maven-release-plugin\]/i,
  /^(?:chore|build)\((?:release|deps(?:-dev)?)\):/i,
]
/** A release or a new number of the program itself. */
const RELEASE = /^(?:\w+(?:\([^)]*\))?!?:\s*)?(?:(?:prepare|start|begin|set|bump|raise|increase|update|new|next)\s+)*(?:for\s+)?(?:the\s+)?(?:next\s+)?(?:release|version|snapshot|development|v)?\s*(?:number\s+)?(?:to\s+|for\s+)?v?\d+(?:\.\d+){1,3}(?:[-.+]?(?:snapshot|alpha|beta|rc|dev)[\w.-]*)?$/i
const RAISE = /\b(?:upgrade|update|bump|raise|aktualisiere?n?|mise à jour)\b/i
const FORMATTING = [
  /^(?:chore|style|refactor)?(?:\([^)]*\))?!?:?\s*(?:run|apply|use|fix|fixed|fixes|add|enable)?\s*(?:prettier|eslint|black|gofmt|rustfmt|clang-format|spotless|ktlint|isort|autopep8|rubocop|checkstyle|php-cs-fixer|linter|lint(?:ing)?)(?:\s+(?:errors?|warnings?|issues?|problems?|fixes|format(?:ting)?|fix|on (?:everything|all files|the code)|config(?:uration)?))*$/i,
  /^(?:chore|style)?(?:\([^)]*\))?!?:?\s*(?:fix(?:ed|es)?\s+|re)?format(?:ted|ting)?(?:\s+(?:the|all|of|whole))*(?:\s+(?:code|source|sources|files?|code ?base|everything|imports?))?$/i,
  /^(?:chore|style)?(?:\([^)]*\))?!?:?\s*(?:fix(?:ed|es)?|remove[ds]?|clean(?:ed)?(?: up)?|sort(?:ed)?|organi[sz]e[ds]?|optimi[sz]e[ds]?)\s+(?:trailing\s+|unused\s+|the\s+)*(?:white ?spaces?|spaces?|tabs?|indent(?:ation|s)?|line (?:ends|endings|breaks)|blank lines|imports?|semicolons?)$/i,
  /^(?:code )?(?:formatierung|formatiert|einrückung(?:en)?|mise en forme|formatage)$/i,
]
const TYPO = /^(?:\w+(?:\([^)]*\))?!?:\s*)?(?:(?:fix(?:ed|es)?|correct(?:ed|s)?)\s+)?(?:an?\s+|some\s+|the\s+|few\s+|small\s+|minor\s+|another\s+|more\s+|spelling\s+)*(?:typos?|spelling(?:\s+(?:mistakes?|errors?))?|typing mistakes?|tippfehler|schreibfehler|rechtschreibung|coquilles?|errata)(?:\s+(?:in|of|on|at)\s+.{1,80}|\s+(?:korrigiert|behoben|fix(?:ed|es)?))?$/i
/** A branch that was brought up to date, or two that were joined, without work of its own. */
const JOINING = /^Merge (?:remote-tracking )?(?:branch|branches|tag|commit) /

export function leftOutWithoutReading(work: { title: string; message: string; files: readonly string[]; fileCount: number | null; joins: number; commits: number; isMerge: boolean; isHidden: boolean }): PastWorkLeftOut | null {
  if (work.isHidden) return 'hidden'
  if (work.joins > 0) return 'joins'
  const title = oneLine(work.title)
  if (work.fileCount === 0) return work.isMerge && JOINING.test(work.message) ? 'joins' : 'empty'
  const versionsOnly = work.files.length > 0 && work.files.length === work.fileCount && work.files.every((file) => VERSION_FILE.test(file))
  if (ROBOT.some((pattern) => pattern.test(title)) || RELEASE.test(title) || (versionsOnly && RAISE.test(title))) return 'versions'
  if (FORMATTING.some((pattern) => pattern.test(title))) return 'formatting'
  return TYPO.test(title) ? 'typo' : null
}
