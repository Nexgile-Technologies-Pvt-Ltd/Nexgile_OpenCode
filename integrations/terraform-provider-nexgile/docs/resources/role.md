---
page_title: "nexgile_role Resource - nexgile"
subcategory: "People"
description: |-
  Roles that the organisation puts together itself.
---

# nexgile_role (Resource)

Roles that the organisation puts together itself.

What the files leave out is what the platform takes then. The token needs the scope `settings_people:write`.

## Example Usage

```terraform
resource "nexgile_role" "log_reader" {
  name        = "Reads the log"
  description = "For the works council"
  made_from   = "viewer"
  rights      = ["audit.read", "usage.read"]
}
```

## Schema

### Required

- `name` (String) The name. At most 200 characters.
- `rights` (Set of String) What whoever has the role may do. An own role only adds rights to the one that a person has. Possible: `cowork.threads.start`, `cowork.comment`, `cowork.approve`, `cowork.merge`, `cowork.files.change`, `cowork.terminal`, `cowork.browser.use`, `cowork.browser.sign_ins`, `cowork.sources.use`, `cowork.settings`, `workspaces.create`, `workspaces.manage`, `environments.manage`, `machines.manage`, `git.manage`, `wiki.edit`, `wiki.manage`, `specs.work`, `specs.projects.create`, `specs.manage`, `automations.pause`, `knowledge.connect`, `knowledge.erase`, `data.ask`, `data.manage`, `company_map.write`, `company_map.approve`, `skills.publish`, `skills.review`, `studio.build`, `studio.entries.approve`, `studio.releases.approve`, `studio.store.approve`, `studio.skills.approve`, `studio.runtimes.manage`, `studio.people.manage`, `people.invite`, `people.manage`, `guests.manage`, `roles.manage`, `organisation.change`, `organisation.export`, `secrets.names`, `secrets.manage`, `tokens.manage`, `audit.read`, `findings.work`, `findings.manage`, `incidents.work`, `incidents.manage`, `rules.manage`, `usage.read` and `budgets.manage`. At most 53.

### Optional

- `description` (String) What it is for, in a sentence. At most 1,000 characters. Left out: `""`.
- `made_from` (String) The role from which it was made: a built-in one, or the id of another own role. Such as `nexgile_role.x.id`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_role.x "<name>"
```
