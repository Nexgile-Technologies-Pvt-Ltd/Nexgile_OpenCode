/**
 * The six packages that a customer gets from a public registry (RDY-5, docs/agents/publish-libraries.md): the four libraries for programs that
 * use agents, and the two kits for whoever writes them. What each one is called, where its sources are, and which files it holds.
 */
import { join, resolve } from 'node:path'

export const REPOSITORY = resolve(import.meta.dir, '../..')
export const REPOSITORY_NAME = 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'
export const REPOSITORY_URL = `https://github.com/${REPOSITORY_NAME}`

export const REGISTRIES = ['npm', 'pypi', 'maven', 'nuget'] as const
export type RegistryId = (typeof REGISTRIES)[number]
export const REGISTRY_NAMES: Readonly<Record<RegistryId, string>> = { npm: 'npm', pypi: 'PyPI', maven: 'Maven Central', nuget: 'NuGet' }

export interface Library {
  id: string
  registry: RegistryId
  /** As the registry knows it. */
  name: string
  /** Its sources, from the root of the repository. */
  folder: string
  /**
   * Every file of each archive, by the end of the name of the archive. `*` is a part of a name, `**` any folder. What is not named here does not belong
   * into the package, and what is named here has to be there.
   */
  holds: Record<string, readonly string[]>
  /** So many bytes at most when it is unpacked. */
  most: number
}

const KB = 1024
const PAPERS = ['LICENSE', 'NOTICE', 'README.md'] as const
const wheel = (module: string, files: readonly string[]): string[] => [...files.map((file) => `${module}/${file}`), ...['METADATA', 'RECORD', 'WHEEL', 'licenses/LICENSE', 'licenses/NOTICE'].map((file) => `*.dist-info/${file}`)]
const source = (module: string, files: readonly string[]): string[] => [...files.map((file) => `*/src/${module}/${file}`), ...PAPERS.map((file) => `*/${file}`), '*/pyproject.toml', '*/PKG-INFO']
const PYTHON_CLIENT = ['__init__.py', '_line.py', 'agents.py', 'aio.py', 'api.py', 'errors.py', 'guard.py', 'memory.py', 'py.typed', 'runtime.py', 'webhooks.py'] as const
const PYTHON_KIT = ['*.py', 'py.typed', 'worker/*.py'] as const
const JAVA = ['Agent', 'Api', 'Area', 'Guard', 'Json', 'Line', 'Lines', 'Memory', 'NexgileException', 'NexgileRuntime', 'Pieces', 'Remembered', 'Run', 'RunEvent', 'SentFile', 'Task', 'Webhook'] as const
const CLIENT_PARTS = ['agents', 'api', 'errors', 'guard', 'index', 'line', 'memory', 'node', 'runtime', 'webhooks'] as const

export const LIBRARIES: readonly Library[] = [
  {
    id: 'npm-runtime', registry: 'npm', name: '@nexgile/runtime', folder: 'sdks/clients/typescript', most: 200 * KB,
    holds: { '.tgz': ['package.json', ...PAPERS, ...CLIENT_PARTS.flatMap((name) => [`dist/${name}.js`, `dist/${name}.d.ts`])].map((file) => `package/${file}`) },
  },
  {
    id: 'npm-adk', registry: 'npm', name: '@nexgile/adk', folder: 'packages/adk', most: 14_000 * KB,
    holds: { '.tgz': ['package.json', ...PAPERS, 'THIRD_PARTY_LICENSES.txt', 'dist/nexgile-agents.mjs', 'dist/index.js', 'dist/check.js', 'dist/folders.js', 'dist/worker.js', 'dist/parts/*.js', 'types/**/*.d.ts'].map((file) => `package/${file}`) },
  },
  {
    id: 'pypi-runtime', registry: 'pypi', name: 'nexgile-runtime', folder: 'sdks/clients/python', most: 300 * KB,
    holds: { '.whl': wheel('nexgile_runtime', PYTHON_CLIENT), '.tar.gz': source('nexgile_runtime', PYTHON_CLIENT) },
  },
  {
    id: 'pypi-adk', registry: 'pypi', name: 'nexgile-adk', folder: 'sdks/python', most: 1_500 * KB,
    holds: { '.whl': wheel('nexgile_adk', PYTHON_KIT), '.tar.gz': source('nexgile_adk', PYTHON_KIT) },
  },
  {
    id: 'maven-runtime', registry: 'maven', name: 'com.nexgile:nexgile-runtime', folder: 'sdks/clients/java', most: 1_500 * KB,
    holds: {
      '-sources.jar': ['META-INF/', 'META-INF/MANIFEST.MF', 'META-INF/LICENSE', 'META-INF/NOTICE', 'com/', 'com/nexgile/', 'com/nexgile/runtime/', ...JAVA.map((name) => `com/nexgile/runtime/${name}.java`)],
      '-javadoc.jar': ['**'],
      '.jar': ['META-INF/', 'META-INF/MANIFEST.MF', 'META-INF/LICENSE', 'META-INF/NOTICE', 'META-INF/maven/**', 'com/', 'com/nexgile/', 'com/nexgile/runtime/', ...JAVA.flatMap((name) => [`com/nexgile/runtime/${name}.class`, `com/nexgile/runtime/${name}$*.class?`])],
      '.pom': [],
    },
  },
  {
    id: 'nuget-runtime', registry: 'nuget', name: 'Nexgile.Runtime', folder: 'sdks/clients/csharp', most: 700 * KB,
    holds: { '.nupkg': [...PAPERS, 'Nexgile.Runtime.nuspec', 'lib/net8.0/Nexgile.Runtime.dll', 'lib/net8.0/Nexgile.Runtime.xml', '_rels/.rels', '[Content_Types].xml', 'package/services/metadata/core-properties/*.psmdcp'] },
  },
]

/** Where the sources of a library are on this machine. */
export const folderOf = (library: Library): string => join(REPOSITORY, library.folder)

export interface Version {
  /** `1.8.0` or `1.8.0-rc.1`: as npm, Maven and NuGet write it, and the release of the Runtime. */
  text: string
  /** `1.8.0rc1`: Python has one form of its own for it (https://packaging.python.org/en/latest/specifications/version-specifiers/). */
  python: string
  /** Nobody gets it who did not ask for it by name. */
  isPreview: boolean
}

const PYTHON_WORDS: Readonly<Record<string, string>> = { alpha: 'a', beta: 'b', rc: 'rc' }

/** One number for all six, that of the release of the Runtime. */
export function versionOf(text: string): Version {
  const [, main, word, count] = /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/.exec(text) ?? []
  if (main === undefined) throw new Error(`"${text}" is no version for all four registries. Take one such as 1.8.0, or 1.8.0-rc.1 (also alpha and beta) for one that is only for trying`)
  if (main === '0.0.0') throw new Error('0.0.0 is the version of what was never released')
  return { text, python: word === undefined ? main : `${main}${PYTHON_WORDS[word]}${count}`, isPreview: word !== undefined }
}

/** The version as this registry writes it. */
export const versionAt = (registry: RegistryId, version: Version): string => (registry === 'pypi' ? version.python : version.text)

/** `*` is a part of a name, `**` any folder, and a `?` at the end says that there may be none. */
export function patternOf(glob: string): { matches: RegExp; mayMiss: boolean } {
  const mayMiss = glob.endsWith('?')
  const text = (mayMiss ? glob.slice(0, -1) : glob).replaceAll(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('**/', '\0').replaceAll('**', '\u0001').replaceAll('*', '[^/]*').replaceAll('\0', '(?:.*/)?').replaceAll('\u0001', '.*')
  return { matches: new RegExp(`^${text}$`), mayMiss }
}
