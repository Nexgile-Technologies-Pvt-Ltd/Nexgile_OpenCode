/** SCN-4: which files of a repository tell its packages, what a project says that has no lock file, and why a file cannot be read. */
import { describe, expect, test } from 'bun:test'
import { LOCK_FILE_MAX_CHARS, needsBeside, packageFilesOf, readLockFile, readPackageFile, throughOf, type LockedPackage } from '../index.ts'

const paths = (...own: string[]) => packageFilesOf(own).files.map((file) => file.path)
const besides = (...own: string[]) => Object.fromEntries(packageFilesOf(own).files.filter((file) => file.beside.length > 0).map((file) => [file.path, file.beside]))
const C = '0123456789abcdef0123456789abcdef01234567'

describe('which files count', () => {
  test('lock files, and what a project asks for only where no lock file stands there or above', () => {
    expect(paths('package.json', 'yarn.lock', 'apps/web/package.json', 'tools/old/package.json', 'README.md')).toEqual(['yarn.lock'])
    expect(paths('a/package.json', 'a/package-lock.json', 'b/package.json')).toEqual(['a/package-lock.json', 'b/package.json'])
    expect(paths('Cargo.toml', 'Cargo.lock', 'crates/x/Cargo.toml', 'pyproject.toml', 'requirements.txt', 'api/Pipfile')).toEqual(['Cargo.lock', 'requirements.txt'])
    expect(paths('pyproject.toml', 'requirements/base.txt', 'requirements/dev.txt', 'pylock.dev.toml')).toEqual(['pylock.dev.toml', 'requirements/base.txt', 'requirements/dev.txt'])
    expect(paths('Gemfile', 'Gemfile.lock', 'gem/gems.rb', 'gem/gems.locked', 'x/Gemfile', 'composer.json', 'php/composer.json', 'php/composer.lock')).toEqual(['Gemfile.lock', 'composer.json', 'gem/gems.locked', 'php/composer.lock', 'x/Gemfile'])
    expect(paths('package-lock.json', 'npm-shrinkwrap.json', 'package.json')).toEqual(['npm-shrinkwrap.json'])
  })
  test('Maven, Gradle and .NET', () => {
    expect(paths('pom.xml', 'bom.json', 'core/pom.xml', 'core/lockfile.json', 'web/bom.json', 'lockfile.json')).toEqual(['bom.json', 'lockfile.json', 'core/lockfile.json'])
    expect(paths('build.gradle.kts', 'gradle/libs.versions.toml', 'app/build.gradle.kts', 'app/gradle.lockfile')).toEqual(['build.gradle.kts', 'app/gradle.lockfile'])
    expect(paths('build.gradle', 'gradle/libs.versions.toml')).toEqual(['build.gradle', 'gradle/libs.versions.toml'])
    expect(paths('build.gradle', 'gradle/dependency-locks/compileClasspath.lockfile', 'buildscript-gradle.lockfile')).toEqual(['buildscript-gradle.lockfile', 'gradle/dependency-locks/compileClasspath.lockfile'])
    expect(paths('a/a.csproj', 'a/packages.lock.json', 'b/b.fsproj', 'c/c.vbproj', 'c/packages.config', 'Directory.Packages.props')).toEqual(['a/packages.lock.json', 'b/b.fsproj', 'c/packages.config'])
  })
  test('the code of others is left out, also in a folder deep below', () => {
    expect(paths('node_modules/x/package-lock.json', 'a/vendor/y/go.mod', 'web/.yarn/z/package.json', 'env/lib/site-packages/q/requirements.txt', 'go.mod')).toEqual(['go.mod'])
  })
  test('a lock file that nothing can read is named, unless its readable form lies beside it', () => {
    expect(packageFilesOf(['bun.lockb', 'package.json', 'a/bun.lockb', 'a/bun.lock'])).toEqual({ files: [{ path: 'a/bun.lock', beside: [] }], unread: [{ path: 'bun.lockb', problem: 'binary' }] })
  })
  test('what is read beside a file', () => {
    expect(besides('yarn.lock', 'package.json', 'apps/web/package.json', 'node_modules/x/package.json')).toEqual({ 'yarn.lock': ['package.json', 'apps/web/package.json'] })
    expect(besides('pom.xml', 'core/pom.xml')).toEqual({ 'pom.xml': ['core/pom.xml'], 'core/pom.xml': ['pom.xml'] })
    expect(besides('Directory.Packages.props', 'src/Directory.Packages.props', 'src/a/a.csproj', 'b/b.csproj', 'c/Directory.Packages.props')).toEqual({ 'b/b.csproj': ['Directory.Packages.props'], 'src/a/a.csproj': ['Directory.Packages.props', 'src/Directory.Packages.props'] })
    expect(besides('app/gradle.lockfile', 'app/build.gradle', 'gradle/libs.versions.toml', 'other/build.gradle')).toEqual({ 'app/gradle.lockfile': ['app/build.gradle', 'gradle/libs.versions.toml'] })
    expect(besides('api/poetry.lock', 'api/pyproject.toml', 'pyproject.toml', 'uv.lock')).toEqual({ 'api/poetry.lock': ['api/pyproject.toml'] })
  })
  test('forty parts of one project keep their own files', () => {
    const own = Array.from({ length: 40 }, (_, n) => [`services/s${n}/package-lock.json`, `services/s${n}/package.json`]).flat()
    expect(paths(...own)).toHaveLength(40)
  })
  test('whether the file beside it is needed at all', () => {
    expect([needsBeside('yarn.lock', '__metadata:\n  version: 8'), needsBeside('yarn.lock', 'a@1:\n'), needsBeside('package-lock.json', '{\n  "packages": {}}'), needsBeside('package-lock.json', '{"dependencies":{}}'), needsBeside('pom.xml', '')]).toEqual([false, true, false, true, true])
  })
})

describe('a project without a lock file', () => {
  const named = (path: string, text: string, beside: string[] = []) => {
    const read = readPackageFile(path, text, beside)
    return 'problem' in read ? read.problem : { whole: read.isWhole, exact: read.packages.map((p) => `${p.isDev ? '~' : ''}${p.name} ${p.version}`), named: read.named.map((p) => `${p.isDev ? '~' : ''}${p.name} ${p.asks}`.trim()) }
  }
  test('Node.js, PHP, Ruby and Rust', () => {
    expect(named('package.json', '{"dependencies":{"express":"^4","old":"npm:ms@^2","ours":"workspace:*","here":"file:../x"},"devDependencies":{"vitest":"~2.1"}}')).toEqual({ whole: false, exact: [], named: ['express ^4', 'ms ^2', '~vitest ~2.1'] })
    expect(named('composer.json', '{"require":{"php":">=8","ext-json":"*","Monolog/Monolog":"^2"},"require-dev":{"phpunit/phpunit":"^10"}}')).toEqual({ whole: false, exact: [], named: ['monolog/monolog ^2', '~phpunit/phpunit ^10'] })
    expect(named('Gemfile', "source 'https://rubygems.org'\ngem 'rails', '~> 7.0', '>= 7.0.4'\n  gem \"rake\"\n# gem 'no'\n")).toEqual({ whole: false, exact: [], named: ['rails ~> 7.0, >= 7.0.4', 'rake'] })
    expect(named('Cargo.toml', '[dependencies]\nserde = "1"\nold = { package = "time", version = "0.1" }\nours = { path = "../x" }\n[dev-dependencies]\ncriterion = "0.5"\n')).toEqual({ whole: false, exact: [], named: ['serde 1', 'time 0.1', '~criterion 0.5'] })
  })
  test('Python', () => {
    expect(named('pyproject.toml', '[project]\ndependencies = ["Flask>=2,<3", "zope.interface"]\n[project.optional-dependencies]\npdf = ["reportlab[extra] (>=4)"]\n[dependency-groups]\ndev = ["pytest~=8.0"]\n[tool.poetry.dependencies]\npython = "^3.11"\nrequests = { version = "^2.25" }\n')).toEqual({ whole: false, exact: [], named: ['flask >=2,<3', 'zope-interface', 'reportlab >=4', 'requests ^2.25', '~pytest ~=8.0'] })
    expect(named('Pipfile', '[packages]\nrequests = "*"\n[dev-packages]\nblack = {version = "==22.1"}\n')).toEqual({ whole: false, exact: [], named: ['requests *', '~black ==22.1'] })
    expect(named('requirements.txt', `flask>=2\nrequests==2.25.1\nboto3\n-r base.txt\n./local\ntool @ git+https://git.example.test/x/tool@${C}\n`)).toEqual({ whole: false, exact: ['requests 2.25.1', `tool git+https://git.example.test/x/tool@${C}`], named: ['flask >=2', 'boto3'] })
  })
  test('.NET with its versions in one file for all, Gradle and its list of versions', () => {
    expect(named('a.csproj', '<Project Sdk="x"><ItemGroup><PackageReference Include="A" Version="1.0.0" /><PackageReference Include="B"><Version>2.*</Version></PackageReference><PackageReference Include="C" /><PackageReference Include="D" /></ItemGroup></Project>', ['<Project><PackageVersion Include="c" Version="1.0.0"/></Project>', '<Project><PackageVersion Include="C" Version="3.1.0"/></Project>'])).toEqual({ whole: false, exact: ['A 1.0.0', 'C 3.1.0'], named: ['B 2.*', 'D'] })
    expect(named('build.gradle', "dependencies {\n  implementation 'org.slf4j:slf4j-api:1.7.36'\n  implementation \"org.x:y:$version\"\n  testImplementation('junit:junit:4.13.2')\n  // implementation 'org.a:b:1'\n  implementation 'org.boot:starter'\n}\n")).toEqual({ whole: false, exact: ['~junit:junit 4.13.2', 'org.slf4j:slf4j-api 1.7.36'], named: ['org.x:y $version', 'org.boot:starter'] })
    expect(named('gradle/libs.versions.toml', '[versions]\nlog = "2.14.1"\nok = { strictly = "1.2" }\n[libraries]\na = { module = "org.a:a", version.ref = "log" }\nb = { group = "org.b", name = "b", version.ref = "ok" }\nc = "org.c:c:3.0"\nd = { module = "org.d:d" }\n')).toEqual({ whole: false, exact: ['org.a:a 2.14.1', 'org.b:b 1.2', 'org.c:c 3.0'], named: ['org.d:d'] })
  })
  test('Maven: the version of a parent and of its list, a range, and what another place says', () => {
    const parent = '<project><groupId>t.x</groupId><artifactId>top</artifactId><version>1.0</version><properties><log.version>2.14.1</log.version></properties><dependencyManagement><dependencies><dependency><groupId>org.log</groupId><artifactId>core</artifactId><version>${log.version}</version></dependency></dependencies></dependencyManagement></project>'
    const part = '<project><parent><groupId>t.x</groupId><artifactId>top</artifactId><version>1.0</version></parent><artifactId>web</artifactId><dependencies><dependency><groupId>org.log</groupId><artifactId>core</artifactId></dependency><dependency><groupId>${project.groupId}</groupId><artifactId>top</artifactId><version>${project.version}</version></dependency><dependency><groupId>a</groupId><artifactId>b</artifactId><version>[1,2)</version></dependency><dependency><groupId>c</groupId><artifactId>d</artifactId></dependency></dependencies></project>'
    expect(named('web/pom.xml', part, [parent])).toEqual({ whole: false, exact: ['org.log:core 2.14.1'], named: ['a:b [1,2)', 'c:d'] })
    expect(named('web/pom.xml', part)).toEqual({ whole: false, exact: ['t.x:top 1.0'], named: ['org.log:core', 'a:b [1,2)', 'c:d'] })
  })
  test('go.mod before 1.17 names only what the project asks for', () => {
    const isWhole = (text: string) => (readPackageFile('go.mod', text) as { isWhole: boolean }).isWhole
    expect([isWhole('module a\ngo 1.16\n'), isWhole('module a\n'), isWhole('module a\ngo 1.17\n'), isWhole('module a\n\ngo 1.22.3\n')]).toEqual([false, false, true, true])
  })
})

test('packages from Git, in every form', () => {
  const git = (path: string, text: string) => readLockFile(path, text)?.packages.map((p) => `${p.name} ${p.version} ${p.git ? p.git.commit : '-'}`)
  expect(git('package-lock.json', `{"lockfileVersion":3,"packages":{"node_modules/a":{"version":"1.0.0","resolved":"git+ssh://git@github.com/x/a.git#${C}"},"node_modules/b":{"version":"1.0.0","resolved":"https://registry.npmjs.org/b/-/b-1.0.0.tgz"}}}`)).toEqual([`a 1.0.0 ${C}`, 'b 1.0.0 -'])
  expect(git('yarn.lock', `"a@github:x/a":\n  version "1.0.0"\n  resolved "https://codeload.github.com/x/a/tar.gz/${C}"\n`)).toEqual([`a 1.0.0 ${C}`])
  expect(git('poetry.lock', `[[package]]\nname = "a"\nversion = "1.0"\n[package.source]\ntype = "git"\nurl = "https://git.example.test/x"\nresolved_reference = "${C}"\n[[package]]\nname = "b"\nversion = "1.0"\n[metadata]\nlock-version = "2.1"\n`)).toEqual([`a 1.0 ${C}`, 'b 1.0 -'])
  expect(git('uv.lock', `version = 1\n[[package]]\nname = "a"\nversion = "1.0"\nsource = { git = "https://git.example.test/x?rev=v1#${C}" }\n`)).toEqual([`a 1.0 ${C}`])
  expect(git('Cargo.lock', `version = 4\n[[package]]\nname = "a"\nversion = "1.0.0"\nsource = "git+https://git.example.test/x?branch=main#${C}"\n`)).toEqual([`a 1.0.0 ${C}`])
  expect(git('composer.lock', `{"packages":[{"name":"x/a","version":"dev-main","source":{"reference":"${C}"}},{"name":"x/b","version":"v1.2.0","source":{"reference":"${C}"}}]}`)).toEqual([`x/a dev-main ${C}`, 'x/b 1.2.0 -'])
  expect(git('Gemfile.lock', `GIT\n  remote: https://git.example.test/x\n  revision: ${C}\n  specs:\n    a (1.0)\n\nGEM\n  remote: https://rubygems.org/\n  specs:\n    b (2.0)\n\nDEPENDENCIES\n  a!\n  b\n`)).toEqual([`a 1.0 ${C}`, 'b 2.0 -'])
  expect(git('Pipfile.lock', `{"_meta":{},"default":{"a":{"git":"https://git.example.test/x","ref":"${C}"},"b":{"version":"==1.0"}}}`)).toEqual([`a git+https://git.example.test/x@${C} ${C}`, 'b 1.0 -'])
})

describe('why a file cannot be read', () => {
  const why = (path: string, text: string) => {
    const read = readPackageFile(path, text)
    return 'problem' in read ? read.problem : read.packages.length
  }
  test('each reason', () => {
    expect(why('package-lock.json', '{\n<<<<<<< HEAD\n"a":1\n=======\n"a":2\n>>>>>>> other\n}')).toBe('conflict')
    expect(why('yarn.lock', 'PK\0\0\0')).toBe('binary')
    expect(why('pnpm-lock.yaml', ' '.repeat(LOCK_FILE_MAX_CHARS + 1))).toBe('too_large')
  })
  test('text of another kind under the name of a lock file is not a project without packages', () => {
    const files = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'poetry.lock', 'uv.lock', 'pylock.toml', 'Pipfile.lock', 'gradle.lockfile', 'pom.xml', 'packages.lock.json', 'packages.config', 'go.mod', 'Cargo.lock', 'composer.lock', 'Gemfile.lock', 'package.json', 'composer.json', 'a.csproj', 'bom.json', 'lockfile.json']
    for (const text of ['<html><body>Sign in</body></html>', 'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12\n', '{"message":"Not Found"', '"a"']) {
      expect(files.filter((path) => why(path, text) !== 'not_readable')).toEqual([])
    }
  })
  test('a project that has no packages yet', () => {
    expect([why('package-lock.json', '{"name":"a","lockfileVersion":3,"packages":{"":{"name":"a"}}}'), why('yarn.lock', '# THIS IS AN AUTOGENERATED FILE.\n# yarn lockfile v1\n\n\n'), why('go.mod', 'module a\n\ngo 1.22\n'), why('Cargo.lock', 'version = 4\n'), why('composer.lock', '{"packages":[]}'), why('gradle.lockfile', '# This is a Gradle generated file\nempty=\n'), why('requirements.txt', '')]).toEqual([0, 0, 0, 0, 0, 0, 0])
  })
})

describe('through', () => {
  const p = (name: string, needs: string[] = [], isDirect: boolean | null = false): LockedPackage => ({ name, version: '1', isDirect, isDev: false, needs: needs.map((one) => `${one}@1`) })
  test('the nearest first, at most five, and circles end', () => {
    const packages = [p('near', ['x'], true), p('far', ['a'], true), p('a', ['b']), p('b', ['x', 'a']), p('x', ['near']), ...Array.from({ length: 8 }, (_, n) => p(`d${n}`, ['b'], true))]
    const through = throughOf(packages)!
    expect(through.get('x@1')).toEqual(['near', 'd0', 'd1', 'd2', 'd3'])
    expect(through.get('a@1')?.slice(0, 1)).toEqual(['far'])
  })
  test('nobody knows where the file does not say it', () => {
    expect(throughOf([p('a', [], null), p('b', [], null)])).toBeNull()
    expect(throughOf([p('a', [], true), p('b')])).toBeNull()
  })
  test('10,000 packages of 500 wishes in less than a second', () => {
    const packages = Array.from({ length: 10_000 }, (_, n) => p(`p${n}`, [1, 2, 3, 4].map((k) => `p${(n * 7 + k * 501) % 10_000}`), n < 500))
    const at = performance.now()
    expect(throughOf(packages)!.size).toBeGreaterThan(9_000)
    expect(performance.now() - at).toBeLessThan(1_000)
  })
})
