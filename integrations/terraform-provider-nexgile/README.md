# Nexgile provider for Terraform and OpenTofu

The settings of an organisation of Nexgile as files: people and groups, roles, Git, secrets, the network, models, budgets, rules and automations.

- [How to use it](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/settings-as-code.md): begin with an organisation that exists, secrets, what to do when something fails.
- [Every resource and data source](docs/index.md), each with an example.
- [A whole company](examples/company) in a handful of files.

It needs Terraform 1.0 or OpenTofu 1.6, or later. For secrets that stand in no state (`…_wo`) it needs 1.11 of either.

## Work on it

You need Go, as `go.mod` names it. The provider asks the [settings API](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/settings-api.md) of the platform and nothing else.

| Where | What |
| --- | --- |
| `internal/kinds/kinds.json`, `docs/` | written from the code of the platform: `cd apps/platform-api && bun scripts/settings-provider.ts`. Never change them by hand |
| `internal/kinds` | the kinds of settings with their fields |
| `internal/api` | the client of the settings API |
| `internal/shape` | values of the API as values of Terraform, and back |
| `internal/provider` | resources and data sources: one code for every kind (`setting.go`), and people (`member.go`) |
| `internal/files` | `write-files`: files of an organisation that exists |
| `cmd/release` | the files of a version |
| `examples/` | each is run against the platform by a test, and stands on its page of `docs/` |

```sh
go test ./...                 # without a platform
gofmt -l . && go vet ./...
```

The tests that need a platform start one on this machine, with a PostgreSQL (`TEST_DATABASE_URL`) and a `terraform` or `tofu` that `TF_ACC_TERRAFORM_PATH` names:

```sh
bun test ./apps/platform-api/src/modules/settings-api/__tests__/provider.acceptance.ts
PROVIDER_TESTS='TestAccEachKind/budgets$' bun test ./apps/platform-api/src/modules/settings-api/__tests__/provider.acceptance.ts
```

A new kind of setting needs its words in `apps/platform-api/src/modules/settings-api/kinds/field-words.ts`, an example here, and the script above; tests name what is missing.
