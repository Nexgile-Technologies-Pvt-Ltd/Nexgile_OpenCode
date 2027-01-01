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
- owns the workspace, or was there in the last 24 hours: with the browser, the app, or [SSH from their own computer](ssh.md).

Every workspace hears with its next word to the platform, every 30 seconds, that something is different, and asks again. So an ended secret, a changed value, a
person who left and a choice of the organisation count within a minute for each command that starts from then on. **A program that runs already keeps what it began with**:
that is how variables work, on every computer.

## In a workspace

| What runs | Whose secrets it has |
| --- | --- |
| commands of an agent, in a chat or a thread that **you** asked for | yours |
| the same, once somebody else writes into the turn that is running | nobody's, until a turn of one person begins |
| work that a schedule, an event from outside, a review or a token of the organisation started | nobody's |
| your own terminal, the terminals and tasks of your [editor in the browser](web-editor.md), and your shells over [SSH](ssh.md) | yours |
| a shell over SSH with a service token | nobody's |
| a terminal that several people use | nobody's; the terminal says **Shared** |
| dev servers, **Run**, hooks, setup commands, tool servers, checks | nobody's |

- **Your own terminal.** Where people can have secrets of their own, each person has a terminal of their own in a chat. Nobody else sees what is written there or
  types into it, and its history is yours alone. It says **Only yours**. A terminal that was open before stays shared, and has nobody's secrets, until somebody restarts it.
- **When a change arrives.** Commands that start have it within a minute, an open terminal at its next prompt. A secret that you add while the agent works comes with your
  next message. A program that runs keeps what it began with, also in the background when the agent has answered; when somebody else writes into the chat, the agent's program and what it left running in the background end first.
- **When the platform does not answer** for longer than about a minute, commands start without your secrets and say which are missing (`nexgile: your own secret NAME is not here
  right now…`). They never get an old value in silence.
- **In results** a value is `[secret NAME]`, in every chat of the workspace, as for the secrets of the workspace. For that the workspace's own program remembers each value that it
  handed out until it starts again, in a file that no command and no terminal can see. What an engine writes down of a long output, for its agent to read, is without values, or only
  the agent of that chat can read it, with the values hidden.

What to look out for:

- **A program that you start can read them**, also one that a colleague wrote into the shared folder. That is so for each variable, on every computer.
- **A file is for everybody.** What a command writes into a file of the workspace, others can read there, and an agent that reads the file shows it as it is.
- A program can change a value (turn it around, encrypt it), and then the results do not know it any more. They do know it as programs usually write one that has special signs: in
  a list of variables (`export -p`, `set -x`), in JSON, in the source of a program, in an address, in a page, and in base64.

## For whoever runs the service

- Tables `personal_secrets`, `personal_secret_places` and `personal_secret_rules` ([database.md](database.md)). The values are encrypted with the key of the
  organisation, each bound to its row, and go along when that key changes.
- Routes: `me.secrets.*` for the person, `personalSecrets.*` for administrators, all for a signed-in person and none for an API token; the choices of the
  organisation are also the kind `personal-secrets` of the [settings for programs](settings-api.md). A runner asks with `POST /internal/v1/runner/personal-secrets`.
- The record ([audit-log.md](audit-log.md)) has `personal_secret.created`, `.changed`, `.deleted`, `.rules_changed` and `.delivered`: names, never a value.
- A person's own export has the names in `own-secrets.json`, the export of the organisation the rows without the values.
- A value that cannot be opened fails the whole answer: a workspace gets all secrets of a person, or none and tries again.
- The workspace's part is in the [README of the runner](../../apps/cloud-runner/README.md#the-own-secrets-of-people-ctl-8). A runner of an older image does not know of them: it asks for none, and its
  terminals stay shared.
