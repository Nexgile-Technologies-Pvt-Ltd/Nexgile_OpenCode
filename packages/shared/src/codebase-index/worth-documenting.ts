/**
 * RPO-8: which files a design document should speak of, by their path alone. The code index and the code coverage take
 * more: tests, settings and texts are read and searched like any code. Only the list of new code without a document asks
 * this, because nobody misses a document about a test, a lock on a version or a README.
 *
 * `isWorthDocumenting` takes source files, pages and database code (`FILE_TYPES`), and leaves out tests, settings, build
 * files, texts and drawings. What is copied or generated is not decided here: `repository-rules.ts` needs the whole list
 * of files for that.
 *
 * Browser-safe and pure (`@nexgile/shared/codebase-index/worth-documenting`).
 */
import { fileTypeOf } from './file-types.ts'
import { canBeMember } from './mainframe-code.ts'
import { fileExtension } from './symbols.ts'

/** Folders of tests, and of what tests read, in any letter case and without `-` and `_`: `integ_tests`, `__mocks__`, `test-data`. */
const TEST_FOLDERS: ReadonlySet<string> = new Set([
  'test',
  'tests',
  'mocks',
  // not `snapshots`, which a product can keep of its data
  '__snapshots__',
  'testdata',
  'testutil',
  'testutils',
  'testhelpers',
  'fixtures',
  'e2e',
  'e2etest',
  'e2etests',
  'androidtest',
  'unittest',
  'unittests',
  'integtest',
  'integtests',
  'integrationtest',
  'integrationtests',
  'systemtest',
  'systemtests',
  'functionaltest',
  'functionaltests',
  'acceptancetest',
  'acceptancetests',
  'loadtest',
  'loadtests',
  'perftest',
  'perftests',
  'cypress',
  '.storybook',
])

const TEST_NAMES: readonly RegExp[] = [
  // refunds.test.ts, refunds.spec.tsx, refunds.e2e.ts, refunds.cy.js, refunds.integration.ts, refunds-test.js
  /[.-](?:test|tests|spec|e2e|e2e-spec|cy|integration)\.[a-z0-9]+$/i,
  // Go, Python, Ruby, PHP, C and C++, Rust, Elixir, Dart: refunds_test.go, refunds_spec.rb
  /_(?:test|tests|spec|unittest)\.[a-z0-9]+$/i,
  // Python: test_refunds.py, conftest.py
  /^test_[^/]*\.py$/,
  /^conftest\.py$/,
  // Java, Kotlin, Scala, Groovy, C#, Swift, PHP, C++: RefundsTest.java, RefundsTests.cs, RefundsIT.java
  /[a-z0-9](?:Test|Tests|TestCase|TestSuite)\.(?:java|kt|kts|scala|groovy|cs|vb|fs|swift|php|cpp|cc|cxx|m|mm)$/,
  /[a-z0-9]IT\.(?:java|kt|groovy)$/,
  // RefundsSpec.scala; not ProductSpec.java, which can be the product's own
  /[a-z0-9]Spec\.(?:scala|groovy|swift)$/,
  // examples of a component that Storybook shows and runs as tests: Button.stories.tsx
  /\.stories\.[a-z0-9]+$/i,
  // what Cucumber and its kin run: checkout.feature
  /\.feature$/i,
]

/**
 * Whether `path` (from the repository's root, with `/`) is a test, or something only tests read: a folder of its path is
 * one that test tools read, or its name follows the pattern of its language's test tools. A folder called `spec` or
 * `specs` alone says nothing: products name features so.
 */
export function isTestPath(path: string): boolean {
  const segments = path.split('/')
  const name = segments.pop() ?? ''
  if (segments.some(s => TEST_FOLDERS.has(s.toLowerCase()) || TEST_FOLDERS.has(s.toLowerCase().replace(/[-_]/g, '')) || /\.(?:unit)?tests?$/i.test(s))) return true
  return TEST_NAMES.some(p => p.test(name))
}

/** Data formats that hold a product's own rules or structure; the others hold settings. */
const DATABASE_CODE: ReadonlySet<string> = new Set(['SQL', 'PL/SQL', 'Prisma'])

/**
 * Build files and settings that are written in the language of the code: `build.gradle.kts`, `vite.config.ts`. The tools are
 * named, as `app.config.ts` is a part of an Angular app.
 */
const BUILD_SCRIPTS: readonly RegExp[] = [
  /\.gradle\.kts$/,
  /^(?:astro|babel|commitlint|craco|cypress|drizzle|esbuild|eslint|jest|lint-staged|metro|next|nuxt|playwright|postcss|prettier|quasar|react-router|remix|rolldown|rollup|rsbuild|rspack|stylelint|svelte|tailwind|tsdown|tsup|unocss|vite|vitest|vue|webpack|wdio)\.(?:[a-z0-9-]+\.)*config\.[cm]?[jt]sx?$/,
  /^webpack\.[a-z0-9.-]+\.[cm]?[jt]s$/,
  /^(?:karma|protractor|wdio)\.(?:[a-z0-9-]+\.)*conf\.[cm]?[jt]s$/,
  /^(?:gulpfile|gruntfile|jakefile)(?:\.babel)?\.[cm]?[jt]s$/i,
  /^(?:setup|noxfile)\.py$/,
  /^(?:build\.rs|build\.zig|package\.swift)$/i,
]

/**
 * Whether a document about the product's code would speak of the file. Of one whose name does not say what it is
 * (`canBeMember`) this says that it can: whoever asks has to know that its content is code.
 */
export function isWorthDocumenting(path: string): boolean {
  return isProductCode(path) && !isTestPath(path)
}

/** The same for a file of which a test is as good as any other: source files, pages and database code, without settings, build files, texts and drawings. */
export function isProductCode(path: string): boolean {
  if (canBeMember(path)) return true
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const type = fileTypeOf(base, fileExtension(base))
  if (!type || type.language === 'SVG' || BUILD_SCRIPTS.some(p => p.test(base))) return false
  return type.group === 'source' || type.group === 'page' || DATABASE_CODE.has(type.language)
}
