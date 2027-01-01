# Secrets of your own

Several people work in one workspace, and a secret of the workspace is there for the commands of all of them. A **secret of your own** is there for your
commands alone: under **Account, Secrets** you save a password or a key under a name, and the commands of your chats, your threads and your terminal have it as a
variable of that name. Two people can have the same name with different values (CTL-8, issue #2388). This page is for the person who saves one, for the administrator
who says what is allowed, and for whoever runs or changes the service.

It stands behind the switch [`cloud.personal_secrets`](../runbooks/kill-switches.md#cloudpersonal_secrets), off by default. Without it the routes answer 403
`feature_disabled`, no workspace gets any, and nothing is deleted.

## Your secrets

- **Name**: capital letters, digits and `_`, as programs read it (`DATABASE_PASSWORD`). A name that a shell or the workspace itself needs is refused and
  says so: `PATH`, `BASH_ENV`, `GIT_…`, `NEXGILE_…` and others.
- **Value**: up to 64 KiB, with line breaks where it has some. **Nobody can read it again, you neither.** You can only put another one in its place.
- **For**: every workspace that you work in, or the ones that you pick, or every workspace with one of the repositories that you pick. A secret whose last
  workspace or repository is gone is for nothing, never for everything. If you leave a workspace, nothing of yours is for it any more, also when you come back.
- **Ends**: a day, or no end.
- At most 100 secrets, and 512 KiB together, because each command gets them all.

You need a role with which you work in workspaces. Who leaves the organisation takes their secrets with them: they are deleted at once.

## The organisation has the name too

Then there are two values for one variable. **Yours counts**, unless your organisation chose that its own does; the page says it at the secret either way. This holds
for a secret of the whole organisation and for one of the workspace.

## What the organisation chooses

Under **Settings, Secrets** an Owner or Admin says:

| Choice | What it does |
| --- | --- |
| whether people can have their own | Off: no command gets any from then on, and nobody can add one. What is there stays, and its people can delete it. |
| only these names | Patterns such as `DEV_*`. A secret with another name stays and does not count; the page of its person says so. |
| whose value counts | The person's (as it comes), or the organisation's, when both have the name. |

They also see a list: which names, of whom, for how many places, how old, when used last, until when. **Never a value.** They can end one.

A [set of rules](rule-sets.md) that names the secrets of a workspace holds for people's own ones too.

## Who gets what

The platform decides at each question, from its own database, and a workspace gets the secrets of one person for that person's work alone. The person

- is on the list of people of the workspace, with a role with which they work there (somebody who looks on gets nothing),
- is a member of the organisation and can sign in,
- owns the workspace, or was there in the last 24 hours.

Every workspace hears with its next word to the platform, every 30 seconds, that something is different, and asks again. So an ended secret, a changed value, a
person who left and a choice of the organisation count within a minute for each command that starts from then on. **A program that runs already keeps what it began with**:
that is how variables work, on every computer.

## For whoever runs the service

- Tables `personal_secrets`, `personal_secret_places` and `personal_secret_rules` ([database.md](database.md)). The values are encrypted with the key of the
  organisation, each bound to its row, and go along when that key changes.
- Routes: `me.secrets.*` for the person, `personalSecrets.*` for administrators, all for a signed-in person and none for an API token; the choices of the
  organisation are also the kind `personal-secrets` of the [settings for programs](settings-api.md). A runner asks with `POST /internal/v1/runner/personal-secrets`.
- The record ([audit-log.md](audit-log.md)) has `personal_secret.created`, `.changed`, `.deleted`, `.rules_changed` and `.delivered`: names, never a value.
- A person's own export has the names in `own-secrets.json`, the export of the organisation the rows without the values.
- A value that cannot be opened fails the whole answer: a workspace gets all secrets of a person, or none and tries again.
