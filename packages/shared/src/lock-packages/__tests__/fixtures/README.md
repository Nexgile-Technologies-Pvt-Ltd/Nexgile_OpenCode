# Lock files of real tools

Made-up projects whose lock files were written by the tools themselves (31 December 2026). `listed.txt` holds what the same tool says is there, as
`name version`, made of its own list. So the readers are compared with the tools and not with what somebody thinks is in a file.

| Folder | Tool | Its own list |
| --- | --- | --- |
| `npm` | npm 10.9.9 | `npm ls --all --json --package-lock-only` |
| `pnpm` | pnpm 10.28.0 | `pnpm list -r --depth Infinity --json --lockfile-only` |
| `yarn1`, `yarn4` | Yarn 1.22.22 and 4.6.0 | `yarn list --json`; `yarn info -AR --json` |
| `bun` | Bun 1.4.5 | `bun pm ls --all`; its `old-ms@2.0.0` is written as what it is, `ms 2.0.0` |
| `pip` | uv 0.11.32 (`uv pip compile`, the form of pip-compile) | `uv pip freeze` after an installation |
| `poetry` | Poetry 2.4.3 | `poetry show --all --format json` |
| `uv` | uv 0.11.32 (`uv.lock` and `pylock.toml`) | `uv export --all-groups --no-hashes` |
| `maven` | Maven 3 | `mvn dependency:list`; `bom.json` is of cyclonedx-maven-plugin 2.9.1, `core/lockfile.json` of maven-lockfile 5.5.2 |
| `gradle` | Gradle with `dependencyLocking` | `gradle dependencies` |
| `nuget` | .NET SDK 8 | `dotnet list package --include-transitive --format json` |
| `go` | Go 1.27.5 | `go list -deps -test -tags jsoniter` (`go mod tidy` counts the parts that are only built with a tag) |
| `cargo` | Cargo 1.100.1 | `cargo metadata` |
| `composer` | Composer 2.8.12 | `composer show --locked --format json` |
| `bundler` | Bundler 4.0.18 | `bundle list` |

The files have `.txt` behind their names, so that no scanner takes them for something that this repository uses. The package from Git lay in a folder of the machine; its address was replaced by one that ends in `.test`. Nothing in these projects is run.
