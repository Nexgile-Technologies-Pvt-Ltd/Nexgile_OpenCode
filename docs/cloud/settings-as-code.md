# Settings as code

What people set on the pages of **Settings** can stand in files (CLI-11): who belongs to the organisation, roles, repositories, secrets, the
network, models, budgets, rules, environments, automations. A colleague reads a change before it is made, `plan` shows what it does, and going
back is one more change. The files are those of [Terraform](https://developer.hashicorp.com/terraform) and [OpenTofu](https://opentofu.org).
The provider that knows Nexgile is [integrations/terraform-provider-nexgile](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/integrations/terraform-provider-nexgile).

```terraform
resource "nexgile_member" "tom" {
  email = "tom@acme.test"
  role  = "editor"
}

resource "nexgile_budget" "all" {
  scope      = "organization"
  period     = "month"
  amount_usd = 4000
}
```

```text
$ tofu plan
  # nexgile_budget.all will be updated in-place
  ~ resource "nexgile_budget" "all" {
      ~ amount_usd = 3000 -> 4000
    }

Plan: 0 to add, 1 to change, 0 to destroy.
```

[Every resource](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/integrations/terraform-provider-nexgile/docs/index.md) has a page with an example, and there is
[an example of a whole company](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/integrations/terraform-provider-nexgile/examples/company). This page says what holds for all of them.

The provider asks the [settings API](/guides/settings-api) and nothing else. So the organisation needs its switch (`cloud.settings_api`), the same
rights, limits and checks hold as on the pages, and each change is a row of the audit log with the name of the token.

## Install it

It is not in the public registries yet. Until then take the files of a version, or build them from this repository (this needs
[Go](https://go.dev); the version stands in `go.mod`), and put them into a folder that the tools look into:

```sh
cd integrations/terraform-provider-nexgile
go run ./cmd/release --version 1.0.0 --out dist --mirror ~/providers
```

That makes the files for each system. `--only linux_amd64` (or `darwin_arm64`, `windows_amd64`) makes those of one computer, which is much faster.

The run [Settings as code](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/workflows/settings-as-code.yml) builds the same zips on GitHub
and keeps them for two weeks. Say in `~/.tofurc` (OpenTofu), `~/.terraformrc` (Terraform) or, on Windows, `%APPDATA%\tofu.rc` or `%APPDATA%\terraform.rc` where the folder is:

```terraform
provider_installation {
  filesystem_mirror {
    path    = "/home/tom/providers"
    include = ["nexgile-technologies-pvt-ltd/nexgile"]
  }
  direct {
    exclude = ["nexgile-technologies-pvt-ltd/nexgile"]
  }
}
```

The provider runs on Linux, macOS, Windows and FreeBSD, with AMD64 and ARM64. It needs Terraform 1.0 or OpenTofu 1.6, or later;
for [secrets that stand nowhere](#secrets) 1.11 of either. Tried with OpenTofu 1.13.10 and Terraform 1.17.3.

## The token

Make an API token with the scopes of what the files set. One of your own stands under **Account**, **API tokens**, and ends when you leave. One that goes on without you is a
service token, which an Owner or Admin makes under **Settings**, **API tokens**. Its scopes, for example: `settings_budgets:write` for budgets, `settings_people:write` for people, and so on.
With `org:read` besides, the provider finds the organisation by its name; without it, give the id. Each page of the documents names its scope. Where the page asks for a fresh sign-in, the token also needs `settings_protected:write`, which lasts a day at most:
make such a token for one run.

```sh
export NEXGILE_URL=https://<host>
export NEXGILE_ORG=acme              # the name in the address of the page, or the id
export NEXGILE_TOKEN=ngp_…
```

`url`, `organization` and `token` can also stand in `provider "nexgile" { }`. Keep the token out of the files.

## Take over an organisation that exists

The provider writes the files for you. After `tofu init` it lies under `.terraform/providers`; any copy of it does:

```sh
terraform-provider-nexgile write-files --dir acme
cd acme
tofu init
tofu plan       # Plan: 412 to import, 0 to add, 0 to change, 0 to destroy.
tofu apply
```

It writes a file for each sort of setting, such as `budget.tf`, with a block for each setting and an `import` block above it, which you can delete after the first `apply`
(import blocks need Terraform 1.5 or OpenTofu 1.6). Where a setting points at another one, the files do too. Secrets are only named in a comment, because nobody can read
them: [say what you want to do with them](#secrets). The command changes nothing on the platform, so reading scopes (`settings_AREA:read`, and `org:read` for the name of the organisation) are enough. What the token or
the plan of the organisation does not allow to read is named, and the rest is written.

| Option | What it does |
| --- | --- |
| `--dir DIR` | The folder; `nexgile` without it |
| `--only budget,secret` | Only these |
| `--managed` | Only what is [kept in code](#what-the-pages-show) already |
| `--for ORG` | For [another organisation](#another-organisation-like-this-one) |
| `--force` | Writes over files that are there and say something else. Without it nothing is written then |
| `--json` | Says what was written, and what could not be read, as JSON |

To take over a single thing, write its block and `tofu import nexgile_group.platform "Platform"`: by its name where it has one, or by its id.
You need no import for people, and none for [what is there from the start](#what-is-there-from-the-start).

### Another organisation like this one

The same command writes files that bring an empty organisation to the state of this one, for example one for tests:

```sh
terraform-provider-nexgile write-files --org acme --for acme-test --dir acme-test   # with a token of acme
cd acme-test
export NEXGILE_TOKEN=ngp_…                                                          # one of acme-test
tofu init
tofu apply
```

They take nothing over and make everything. Left for a person: the GitHub app, which is installed in the new organisation, owners who are none there yet,
secrets, and the ids of projects and workspaces that a setting names. Each stands in a comment, or the command names it. When `apply` stops at one of them the
rest is made; repair the line and start it again.

## What is there from the start

There are two sorts of settings.

- **What the files make**, such as a group, a budget or an automation. What the files leave out is what the platform takes then. When the block goes, the thing is deleted.
- **What every organisation has from the start**, such as the time zone, the network access or the review of a repository. The files change what they say and leave the
  rest as it is. When the block goes, the setting gets back what it had before the files; `keep_on_destroy = true` leaves it. To make a field empty, name it in `cleared`,
  because leaving it out changes nothing: `cleared = ["limit_day_usd"]`.

There is at most one of some things: one secret with a name, one budget for all work of the organisation. When it exists already and the files want to
make it, the run stops there and says which command imports it. When it stands exactly as the files say, the provider takes it over and says so. That
is what makes a run that was killed go on: start it again.

## People

- Whoever is not there yet is invited. Their role, and what else the files say, holds from the moment they accept: apply once more then. Until then `status` is `invited` and `user_id` is empty,
  so take them out of a list with `compact`: `people = compact([nexgile_member.tom.user_id, nexgile_member.lena.user_id])`.
- Whoever is there already is taken over, with a warning.
- `send_email = false` invites without an email. You pass on the link from the page **Members**.
- When the block goes, the person leaves the organisation, or their invitation ends. `keep_on_destroy = true` leaves them.
- `role` is `admin`, `editor` or `viewer`. Roles of your own come on top with `nexgile_role_holder`. Who owns the organisation is decided on the page, and no token changes the role of its own person.
- Where people come from a directory (SCIM), change them there.

## The company map

The entries of the company map can stand in the files too. They are the only ones that somebody has to approve: what the files say waits in the map, and nothing counts before a person looked at it.
How that works, with the files for it, stands in [The company map for programs](company-map-as-code.md#the-map-in-terraform-and-one-entry-at-a-time).

## Secrets

The state of Terraform and OpenTofu is a file that holds what the files said last, also the secrets: `value = var.npm_token` stands there in plain text, although no plan shows it.
Three things help.

**Write-only arguments** (Terraform or OpenTofu 1.11 and later) avoid it. Each secret has a second argument with `_wo` behind its name. What stands there goes to
the platform and into no state. The tools cannot see that it changed, so raise the version beside it to write it again. Make the variable `ephemeral` too, else a saved plan holds it.

```terraform
variable "npm_token" {
  type      = string
  ephemeral = true
}

resource "nexgile_secret" "npm" {
  name             = "NPM_TOKEN"
  kind             = "env"
  value_wo         = var.npm_token
  value_wo_version = 1
}
```

**Leave the value out of the files.** A secret that exists can be imported and kept in the files without a value: they then say who may use it, and its value is set on the page.

**Encrypt the state** where it has to hold secrets, with the [encryption of OpenTofu](https://opentofu.org/docs/language/state/encryption/) or a backend that does it, and give few people access to it.

A secret is shown in no plan, no message and no error of the provider. When somebody changes one on the page, the next plan writes the one of the files again. For the
places where specifications are published, sources with the account of each person, sources of security findings and the address of an agent for incidents nobody can tell that,
because the platform does not say when their secret was changed: raise the version, or change the setting.

## What the pages show

A setting that the files have changed says **Managed by code** on its page, with the name of the token, and whoever changes it there is told that the next run may take it back.
After an import that sign comes with the first change. Whoever changes it all the same makes a difference that the next `plan` shows: put it into the files, or let `apply` take it back.

## When something fails

| What you see | What it is |
| --- | --- |
| `The platform would refuse it`, before anything is changed | A value that the platform does not take, at the line where it stands |
| Words of the platform, at a line | It has refused the change, as the page would. What does not depend on it goes on |
| `There is one by this name`, in a plan | Somebody made it by hand. Import it with the command that stands there, or the platform refuses yours or makes a second one |
| `This part of the platform is off`, in a plan | The run will be refused until somebody switches it on for the organisation |
| `There is one already`, with a command | Somebody made it by hand. Import it with that command, or give yours another name |
| `It is kept in code already` | Another block, other files or another token have set it. Two that set one thing write over each other: take one away |
| `somebody changed … since the plan` | It is not written over. Plan again and look |
| `insufficient_scope` | The token lacks the scope that the message names |
| `feature_disabled` | This part of the platform is off for the organisation, for example because `nexgile_ai_use` turned AI off |
| `the platform knows nothing of …` | The platform is older than the provider |
| A run that stopped in the middle | Start it again. Nothing is made twice |

A person may write 120 settings a minute. The provider waits when the platform says so and goes on, so a first run with 500 secrets takes 4 to 5 minutes. A plan reads each kind once: it takes a few seconds, also for thousands of settings.

A new version of the provider reads the state of an older one. To go back to an older one, install it again; what only the new one knows has to go out of the files first.

## What does not work with it

- **To make an organisation, or to choose its owners.** `nexgile_organization` changes the name and the address of the one that exists.
- **To connect a person's account**, such as GitHub's app, a chat program or an account of a person: somebody has to agree in the browser. Afterwards their settings can stand in files.
- **Repositories** come from the connected Git servers: `data "nexgile_repository"` finds one by its name, and reviews, wikis, environments and rules for it are resources.
- **Single sign-on** can be read and not set, because a mistake there would lock everybody out.
- **The budget of an agent of Studio** and other things that belong to one project stand in the project.

The [list of what only a person sets](/guides/settings-api#what-only-a-person-sets) has the reasons.

## For whoever runs Nexgile

There is nothing to install on the platform. The switch is `cloud.settings_api` (`docs/cloud/feature-flags.md` in the source). The provider sends its name and version as `User-Agent`.

A version is made with `go run ./cmd/release --version 1.0.0 --sign KEY`: a zip for each system, `SHA256SUMS`, its signature (an RSA key; the registry of Terraform takes no other) and the manifest of the registries. The same commit gives the same bytes.
The registries take a provider only from a public repository of its own by the name `terraform-provider-nexgile`. To publish there waits for the owner of this repository; the steps are in [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

The pages of the resources and the list of kinds in the provider are written from the code of the platform (`cd apps/platform-api && bun scripts/settings-provider.ts`), and a test fails when they are not of today.
How to work on it stands in its [README](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/integrations/terraform-provider-nexgile/README.md).
