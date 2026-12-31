/**
 * What a model is shown of a repository so that it can say what its code needs (MCH-4, "Write it for me"): the files that tell how it is installed, built and
 * tested, and a list of what else there is. Pure: paths in, paths and a text out.
 */
import { ENVIRONMENT_FILE, isEnvironmentFile } from '@nexgile/shared/environments'

export const SHOWN = Object.freeze({
  files: 40,
  /** Characters of one file, and of all of them. */
  fileChars: 12_000,
  chars: 110_000,
  /** Lines of the list of paths. */
  paths: 400,
})

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const depthOf = (path: string): number => path.split('/').length - 1

/** What says it best comes first. A path below the described folder counts as if that folder were the repository; the others as further away. */
const KINDS: ReadonlyArray<{ of: RegExp; most: number }> = [
  // what the team already says for machines like ours
  { of: /^(?:\.nexgile\/environment\.ya?ml|\.devcontainer(?:\/(?:[^/]+\/)?devcontainer)?\.json)$/, most: 3 },
  // what installs it: the project's own files, and which version of its language it wants
  { of: /^(?:package\.json|pnpm-workspace\.yaml|\.npmrc|\.yarnrc\.yml|bunfig\.toml|\.nvmrc|\.node-version|\.tool-versions|mise\.toml|\.mise\.toml|\.python-version|pyproject\.toml|setup\.py|setup\.cfg|pipfile|requirements[\w.-]*\.txt|environment\.ya?ml|go\.mod|go\.work|cargo\.toml|rust-toolchain(?:\.toml)?|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle-wrapper\.properties|global\.json|nuget\.config|directory\.packages\.props|[^/]+\.(?:sln|slnx|csproj|fsproj)|composer\.json|gemfile|\.ruby-version|mix\.exs|deno\.jsonc?|pubspec\.yaml|cmakelists\.txt)$/i, most: 16 },
  // how the team builds and tests it
  { of: /^(?:makefile|justfile|taskfile\.ya?ml|tox\.ini|noxfile\.py|turbo\.json|nx\.json|procfile|dockerfile[\w.-]*|[\w.-]*\.dockerfile|(?:docker-)?compose[\w.-]*\.ya?ml|\.env\.(?:example|sample|template))$/i, most: 8 },
  { of: /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|azure-pipelines[\w.-]*\.ya?ml|bitbucket-pipelines\.yml|\.circleci\/config\.yml|jenkinsfile|\.travis\.yml)$/i, most: 4 },
  { of: /^(?:readme|contributing|development|developing|hacking|install|setup|getting[-_]started)(?:\.[\w]+)?$/i, most: 5 },
]
/** Of several files of one CI the one that builds and tests says the most; one that publishes or labels says nothing. */
const CI_RANK = (path: string): number => (/(?:^|[-_/])(?:ci|test|tests|build|check|checks|main|pr)[^/]*$/i.test(path) ? 0 : /release|publish|deploy|label|stale|codeql|docs/i.test(path) ? 2 : 1)

const isWorkflow = (path: string): boolean => /^\.github\/workflows\//i.test(path)

/** The files to show, the most useful one first. `folder`: the described one, '' is the top. */
export function filesToShow(paths: readonly string[], folder: string): string[] {
  const inFolder = folder === '' ? '' : `${folder}/`
  const out: string[] = []
  for (const { of, most } of KINDS) {
    const found = paths
      .map((path) => {
        const isOurs = path.startsWith(inFolder)
        const rel = isOurs ? path.slice(inFolder.length) : path
        // whole paths that count from the described folder, or files of a name, wherever they are
        const fits = of.test(rel) || (!isWorkflow(rel) && !isEnvironmentFile(rel) && of.test(nameOf(path)) && depthOf(rel) <= 3 && !/(?:^|\/)(?:fixtures?|testdata|examples?|templates?|third_party|vendor)\//i.test(path))
        return fits ? { path, far: depthOf(rel) + (isOurs ? 0 : 1), rank: isWorkflow(path) ? CI_RANK(path) : 0 } : null
      })
      .filter((one) => one !== null)
      .sort((a, b) => a.far - b.far || a.rank - b.rank || a.path.localeCompare(b.path))
    out.push(...found.slice(0, most).map((one) => one.path))
  }
  return [...new Set(out)].slice(0, SHOWN.files)
}

/**
 * The paths of a repository on a page: everything near the top, and of what lies deeper the folders with the number of their files. A large repository has
 * tens of thousands, which nobody needs for this.
 */
export function pathsOnAPage(paths: readonly string[], folder: string, most = SHOWN.paths): string {
  const inFolder = folder === '' ? '' : `${folder}/`
  const near = paths.filter((path) => depthOf(path) <= 1 || (path.startsWith(inFolder) && depthOf(path.slice(inFolder.length)) <= 2)).sort()
  const shown = near.slice(0, most)
  const seen = new Set(shown)
  const deeper = new Map<string, number>()
  for (const path of paths) {
    if (seen.has(path)) continue
    const top = path.split('/').slice(0, 2).join('/')
    deeper.set(top, (deeper.get(top) ?? 0) + 1)
  }
  const folders = [...deeper].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const room = Math.max(20, most - shown.length)
  return [
    ...shown,
    ...folders.slice(0, room).map(([top, count]) => `${top}/… (${count} ${count === 1 ? 'more file' : 'more files'})`),
    ...(folders.length > room ? [`… and ${folders.length - room} more folders`] : []),
  ].join('\n')
}

/** A text as much of it as fits, from its beginning: what installs a project stands there. */
export const cutText = (text: string, most = SHOWN.fileChars): string => (text.length <= most ? text : `${text.slice(0, most)}\n… (the rest of ${text.length} characters is left out)`)

/** Where the description stands in the repository. */
export const placeOf = (folder: string): string => (folder === '' ? ENVIRONMENT_FILE : `${folder}/${ENVIRONMENT_FILE}`)
