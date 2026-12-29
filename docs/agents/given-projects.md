# Give a project to other organisations

A project in the [app store](app-store.md) of your organisation is for your own people. You can also give it to everybody who uses Studio. Then it stands in the app store of every
organisation, with the name of yours as its maker.

**This is off until Nexgile switches it on**, and then until an owner of your organisation allows it. Nobody outside sees anything before a person at Nexgile has read it and said yes, and
never more than the version that you sent.

## Before you give something

Ask yourself three things. Nexgile asks them too:

- **Is it yours to give?** Whoever takes it may use it, change it and pass it on, as the licence says that you choose.
- **Does it work for somebody who does not know your company?** The rules, limits and texts in it are read as an example.
- **Who answers?** Your organisation stands there as the maker. Somebody has to mend it when others report a mistake.

## The way of a version

1. **An owner allows it**, once for the organisation: in the app store, on the page **For other organisations**. Without that nobody sends anything.
2. **Your own app store approved it.** What goes out is a version that stands there already.
3. **Somebody sends it**: an owner, an admin or a [Studio approver](../cloud/organisations-and-roles.md#studio-approvers). They choose an industry, a licence, write what is new, and confirm that it may
   go out.
4. **A program looks at it.** When it finds one of [these things](#what-the-program-looks-for), nothing is sent. The page names the file and the line of each place.
5. **A person at Nexgile reads it.** They see the files, what is different from the version before, and what the program noted. They say yes, or no with a reason.
6. **Everybody sees it.** Until a newer version has a yes, they go on seeing the one before.

You read on the page how far it is, and who sent it when. Whoever sent it gets a [notice](../cloud/notifications.md) of the decision. The page never says who at Nexgile decided.

## What the program looks for

| It stays here because of | What counts |
| --- | --- |
| A secret | A password, a key, a token or a certificate, in any file, and in the title and the words beside it |
| The address of a system | An address inside a company, or one that a request goes to. The made-up ones that the examples use are fine |
| A person | The name or the email address of somebody in your organisation, and every real email address |
| A program | A script, a macro or another file that runs. A project for others is made of texts, tables and settings only |
| A hidden order | Words that tell a model to forget its instructions, or characters that nobody sees |
| The licence | A file that says something else than the licence that you chose |
| Other projects and closed files | A project that needs another one of yours, or a file that nobody else could read |
| Tests | Fewer than eight tests, an agent or a flow without one, or tests that failed the last time |
| A mistake | An error of the [check of the package](package-format.md) |

It finds known shapes. It does not understand a text, so read what you send. What is less certain it does not stop. It notes it for the person who reads: a telephone number, the number of an account, a page on
the web, a table row that no test reaches, tests that nobody has run.

## Take it back

**Take it back** is there at every time, for whoever may send:

- **A version that waits or was refused** is deleted. Nobody outside has seen it.
- **A project that everybody sees** leaves the app store of every other organisation at once, and its files are deleted here. **Copies that others made before stay with them.** They are told, with the
  reason that you write. A copy is a project of its own, and nobody can take it out of another organisation.

When an owner stops allowing it, everything that waits is taken back. What everybody sees stays until somebody takes it back.

A newer version that gets a yes later opens the project again, and whoever has a copy can take what is new.

## Projects of other organisations

They stand in the app store under **From other organisations**, below your own and the ready ones. Each card says who made it. Its page has the same as every project in the store, and also:

- **the licence**, and what it lets you do,
- **when somebody at Nexgile read this version**. That is a look at what is in it. It is no promise that the project does the right thing in your company,
- **the versions**, and what is different between two of them,
- **Report it**, for everything that should not be there.

**Use it** makes a full copy, as with every project of the store. [The approvals of another organisation](map-review.md) do not come along, no secret and no connection does, and every agent in it has only the rights that
your Runtime gives it. Look at its rules and texts before you ask for a release: [your own people approve it](release.md), as always.

Your project remembers what it was made from. When its maker has a newer version, the project says so, and **Take the changes** brings them in as [described there](app-store.md#when-there-is-a-newer-version).
Nothing changes by itself. When the project was taken back, your copy says so with the reason, and goes on working.

## Report it

Press **Report it** on the page of the project, choose what is wrong, and write it down for somebody who does not know your company. Everybody who sees the project can do it, a viewer too.

Nexgile reads it, and answers. You find the answer on the page **For other organisations**, under **What you reported**, also when the project is gone by then. The maker does not learn who
reported it, or from which organisation. Do not put a secret or the name of a customer into a report.

## Who may do what

| | Owner | Admin | Studio approver | Editor | Viewer |
| --- | --- | --- | --- | --- | --- |
| Allow it for the organisation, or stop it | Yes | | | | |
| Send a version, take it back | Yes | Yes | Yes | | |
| See what the organisation gives | Yes | Yes | Yes | Yes | Yes |
| Read why a version was refused | Yes | Yes | Yes | | |
| Look at projects of others, report them | Yes | Yes | Yes | Yes | Yes |
| Make a project from one | Yes | Yes | Yes | Yes | |

A [personal space](../cloud/organisations-and-roles.md) can use projects of others and gives none: an organisation has to answer for what goes out. An entry of a [unit](units.md) is sent by whoever may
approve releases in that unit. A [program with a token](studio-for-programs.md) reads all of this, and allows, sends, takes back and reports nothing.

## Limits

| | |
| --- | --- |
| Projects that an organisation gives at the same time | 50 |
| Approved versions that are kept of each | 10. When another one gets a yes, the oldest one goes |
| All versions together | 200 MB |
| Reports of one organisation about one project that wait for an answer | 5 |

## For developers

- Switches: `studio.gaps.lib`, and `studio.given_projects`, which is off by default ([how to open it](given-projects-operators.md)).
- The routes are in `packages/platform-client/src/schemas/studio-given.ts` and the service in `apps/platform-api/src/studio/given`. The program that looks is `lookForOthers` of
  `@nexgile/agent-spec/for-others`.
- Four tables: `studio_giving`, `studio_given_projects`, `studio_given_versions` and `studio_given_reports` ([database](../cloud/database.md)). Row-level security keeps each row to the organisation that made it. Another one gets
  approved versions only, through the functions `studio_given_shown` and `studio_given_files`. So a mistake in the service cannot show a version that waits.
- The [record](../cloud/audit-log.md) has every step, under `studio.giving.` and `studio.given.` in the organisation of whoever did it, and under `admin.studio_given_` what Nexgile decided. No line holds a text of a project,
  a reason or a report.
