# Are we affected?

On the morning on which a well-known package turns out to be harmful, one question is asked: which of our repositories have it? Cowork answers it in less than a second,
over all repositories, without a workspace (SCN-4).

The switch is `cloud.findings`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudfindings)). To start repairs, `cloud.start_outside` has to be on too.

## Ask

Open **Cowork**, **Overviews**, **Security**, then **Are we affected?**. Write a package with its versions, or the number of a weakness, and press **Look**.

| You write | It means |
| --- | --- |
| `left-stream before 2.4.1` | every version below 2.4.1 |
| `left-stream 2.4.0` | this version alone |
| `log4j-core from 2.0 before 2.17.1 except 2.12.4` | a stretch with an exception |
| `>=1.0 <2`, `^1.2`, `~> 1.2`, `[1.0,2.0)`, `1.x` | as the systems of packages write it |
| `left-stream` | who has it at all, in whatever version |
| `pypi:requests before 2.32`, `pkg:npm/left-stream@2.4.0` | one system alone. Two systems can have different packages with the same name; the page then offers each of them |
| `CVE-2026-12345`, `GHSA-…`, or the address of its page | everything that the weakness is about |

Each system compares versions in its own way, and so does the answer: `1.10` is newer than `1.9`, and `2.0.0-rc.1` comes before `2.0.0`.

The question stands in the address of the page. A link shows the same question to somebody else, with the answer for the repositories that they may open.

### The answer

| Column | What it says |
| --- | --- |
| Repository | its name, the files that name the package, and whether it is only for development |
| Version | every version that is there and that is affected |
| Through | the packages of the project that bring it, or **itself** when the project asks for it |
| Since | when it came. **Or earlier**: it was there when the repository was read for the first time |
| Looks after it | who the `CODEOWNERS` file names for the lock file |

- **It is not sure** stands where nobody can know: a package that comes straight from a Git repository, and a project without a lock file, of which only the wish is known (`^2.0`).
- A package with an alias is found under its real name.
- **What could not be read is named**, with the file and the reason. Press the name to see it in the list below.
- Only repositories count that you may open at the Git host. Whoever looks after the security of the organisation (Owners and Admins) also sees how many others are affected, without their names.

## New weaknesses

The platform reads [the open database](#the-open-database) once a day and compares it with every package that it knows.

- **New since yesterday** has every weakness that became known and is about a package that you use, in whatever version, with the number of repositories that it hits.
- A weakness that hits a repository stands in the list of [security findings](security-findings.md), once for each package and file. When the package is raised, the finding is closed after the next push.
- Owners and Admins get **one message** for all that came at the same time, when something is at least as serious as the settings of Security say. The message does not name the package: an email stays in a mailbox
  when a right is gone.

## Repair

**Repair** gives one repository to an agent, **Let agents repair all** every one that is affected. Each repository gets a thread and a pull request of its own; they begin one after the other, as in
[Repair in groups](other-scanners.md#repair-in-groups). The package goes to the lowest version without the weakness. Where none is known, the agent looks for a way around it. A person decides whether a pull request is merged.

A row says **In repair** as soon as an agent has it or will have it, so nobody gives it away twice. Nothing is offered for what a person accepted or called no problem, for a marked version, and for a
question without versions. It needs the role Editor.

## What is read

The default branch of each repository is read after each push, and once a day, because word of a push can be lost. Nothing is installed and nothing of the repository runs.

| System | Files |
| --- | --- |
| npm | `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` (1 and later), `bun.lock` |
| PyPI | `poetry.lock`, `uv.lock`, `pdm.lock`, `pylock.toml`, `Pipfile.lock`, `requirements*.txt` |
| Maven | `gradle.lockfile`, `pom.xml`, `lockfile.json`, `bom.json` of a project |
| NuGet | `packages.lock.json`, `packages.config`, `*.csproj` with `Directory.Packages.props` |
| Go | `go.mod` |
| crates.io | `Cargo.lock` |
| Packagist | `composer.lock` |
| RubyGems | `Gemfile.lock`, `gems.locked` |

- **A project without a lock file** is read from what it asks for (`package.json`, `pyproject.toml`, `build.gradle`, `Gemfile` and so on). Exact versions count; of a range only the range is known.
- `bun.lockb` is not written as text and cannot be read. Write a `bun.lock` beside it.
- Maven has no lock file of its own. A `pom.xml` says the versions that it names, with its parents in the repository, and not what these packages bring along. A `bom.json` or `lockfile.json` beside it does.
- Folders with the code of others (`node_modules`, `vendor` and the like) are left out.
- At most 300 files of a repository, 50,000 packages and 32 MB of a file are read. What goes beyond is named on the page.

**Mark a version** in the list **What was read** to have a release read as well: a branch, a tag or a commit, up to 20 for each repository. It is compared with every new weakness too, so the question "is the version that our customers
have affected?" has an answer.

When the Git host is away, or does not let the platform in any more, what was read before stays, and the page says so.

## Lists for others

Customers and authorities ask for a list of what is inside (an SBOM). **Lists for others** gives one file for each repository and version, in the [CycloneDX](https://cyclonedx.org/specification/overview/) format 1.6 (JSON): each
package with its version, its `purl`, and what brings it. **All** gives one archive with a file for each repository. The archive holds what you may open, and nothing else.

Every file that somebody takes stands in the audit log (`security.packages_exported`).

## Who may what

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Ask, see what was read, take the lists | yes | yes | yes |
| Read now, mark a version, repair | no | yes | yes |
| See how many others are affected; get the message | no | no | yes |

For programs the same is there over the [REST API](rest-api.md), with a token that has `security:read`, or `security:write` to mark and to read again: `GET /api/v1/orgs/:orgId/security/packages/answer?q=…`. A repair is started
by a person who is signed in.

## The open database

The weaknesses come from [OSV.dev](https://osv.dev), which gathers them from many sources. **No name of a package of yours leaves the platform:** it takes the whole file of each system (`all.zip`) from
`https://osv-vulnerabilities.storage.googleapis.com` once a day, the same file for everybody, and compares it here. It reads only the systems that somebody on the platform uses.

- When the service gives no answer, or its file is broken, cut off or suddenly much smaller, what was known stays. The page says how old it is, and the platform tries again every hour.
- The service that runs the platform must reach this address. An own copy works too: `ADVISORIES_URL` names where it lies, with the same folders. With an empty `ADVISORIES_URL` no weaknesses are read; asking for a package with its
  versions works all the same ([platform-api.md](platform-api.md)).

Where the entries come from, and under which licence they may be used:

| Source | Licence |
| --- | --- |
| GitHub Advisory Database, Python Packaging Advisory Database, Go Vulnerability Database | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| RustSec Advisory Database | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| Malicious Packages (OpenSSF) | [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) |
| Other sources | [as the database lists them](https://google.github.io/osv.dev/data/) |

Each weakness on the page leads to its page at OSV.dev, where its source is named.

## On a developer's machine

`bun run cloud:dev` has a made-up database of weaknesses on port 4130 ([local-stack.md](local-stack.md)). It gives what the real one gives, and remembers every question, so a test sees that nobody asked with the name of a package.

```sh
# a weakness of left-stream from 2.4.0 before 2.4.1
curl -d '{"put":[{"id":"GHSA-2222-3333-4444","summary":"Sends files to a stranger","published":"2027-01-06T21:14:00Z","database_specific":{"severity":"CRITICAL"},
  "affected":[{"package":{"ecosystem":"npm","name":"left-stream"},"ranges":[{"type":"SEMVER","events":[{"introduced":"2.4.0"},{"fixed":"2.4.1"}]}]}]}]}' http://127.0.0.1:4130/_dev/advisories
# what was asked, and the state of its files: ok, away, broken, half, emptied
curl http://127.0.0.1:4130/_dev/advisories
curl -d '{"state":"broken","system":"npm"}' http://127.0.0.1:4130/_dev/advisories
```

It is read once a day there too. To read it now: `update advisory_reads set next_read_at = now()` in the database of the machine; the job looks every minute.

## How it is built

- `packages/shared/src/lock-packages` reads the files, `packages/shared/src/package-versions` compares versions and understands the question. Both have tests against the lists of the tools themselves.
- `apps/platform-api/src/security/packages`: `jobs.ts` (when something is read), `read.ts` (one place), `advisories.ts` and `zip-file.ts` (the open database), `look.ts` (which package has which weakness), `answer.ts`, `news.ts`, `repair.ts`,
  `cyclonedx.ts`.
- Four tables of the organisation (`security_package_places`, `_files`, `security_packages`, `security_package_notices`) and three for all (`advisories`, `advisory_ranges`, `advisory_reads`): [database.md](database.md).
- The page: `apps/web/src/cloud/security/packages`. Browser tests: `apps/web/e2e/cowork-packages.e2e.ts` and `cowork-packages-repair.e2e.ts`.
