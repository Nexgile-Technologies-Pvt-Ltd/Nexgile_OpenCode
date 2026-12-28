# The app store: projects to begin with

Few companies want to begin with an empty page. The app store has whole projects that work: a flow, agents, rules, limits, approvals and tests.
Take one, and it is yours. You change what is different in your company, and [test it again](tests.md).

There are two kinds:

- **Ready projects** come with Nexgile. They are the same for everybody, and nobody can change them.
- **Projects of your organisation** are put in by your own people, for your own people. No other organisation ever sees them.

## The ready projects

| Area | Project | What it does | It needs |
| --- | --- | --- | --- |
| Customer service | Answers from your help texts | Answers a question out of your texts and names the source. A person answers what the texts do not say | Your texts |
| Customer service | Goodwill after a complaint | One agent leads, helpers look things up, code calculates and books | A finance system |
| Customer service | From the front desk to finance | One agent answers, and hands over to another one with other rights when it is about money | A finance system |
| Sales | Sort new enquiries | Reads what somebody wants, a table says what happens next, and a second agent drafts the answer | |
| Sales | Offer from a request | Finds the goods, looks up prices, adds up and takes off the discount. A person agrees to large offers | |
| People | Leave request | Says yes at once where the rules are clear, and asks the manager in every other case. It never says no by itself | |
| Finance | Refund from a letter | Reads a letter, looks at the invoice, decides by a rule and books | A finance system |
| Finance | The claims of a day | Many claims, five at a time, each result checked by code | A finance system |
| Finance | New bank details of a supplier | One agent reads, another one compares, a person decides | A finance system |
| Finance | Check an expense report | Reads each receipt, and code holds it against your limits. A person in finance looks only at what does not fit | |
| IT | Sort the tickets of the IT desk | Reads a ticket, a table says how urgent it is, and the person on call hears of it when everybody is stopped | A service desk |
| Operations | A delivery comes late | Finds over several documents which orders wait for a part. A table says how bad it is, and the planner decides | Your lists |
| Law | Check a contract against your rules | Quotes what a contract says about five points and holds each against your rules. A lawyer reads only what does not fit | |
| Law | Somebody asks for their data | Finds out what a person wants, checks the address they write from, and lists what has to be done until when | |

Five of them are also the [templates](templates.md), which show how agents can work together.

Each of them passes the check of the package without an error, and has at least eight tests of its own. How each one did in its tests with a real
model stands in the [test scenarios of Studio](../test-scenarios/studio/README.md), under `STO`.

Nothing in them names a real company or a real person. The finance system and the service desk are [made up](local-stack.md).

## Use one

On Studio's first page, press **App store**. Search for a word, or choose an area of work. **Works without a business system** leaves only what needs nothing but a model.
The page of a project shows its flow, agents, rules, texts, tests and files, before you decide.

Press **Use it** and give it a name. You need the right to make projects. A viewer looks at everything in the store, and cannot use it.

What you get is a **full copy** as version 1 of a new project, with its tests. The package is called as you call the project. Nothing that happens in the store
later changes your project by itself.

Before it works for real, a project still needs what the store says about it:

- **Business systems:** an operator [connects them](http.md) in the Runtime, under the names that the project uses.
- **Models:** the Runtime has to have [one for each name](models.md) that the project asks for.
- **People:** somebody has to have each role that is asked for a decision. Without one, a case waits.

The entries of its business map are proposals. The [approvals of another organisation or project](map-review.md) do not come along: an owner in your
company looks at each of them.

## Put one of yours in

Whoever may make projects can offer one to the others. Open it and choose **Project**, **Put into the app store**. Say what it does, for somebody who does not know it, and which area of work it is for.

1. **Studio checks it.** A project with an error in its package stays out.
2. **Studio looks for what must not be there.** It names the file and the line of each place:
   - a password, a key or another secret,
   - the address of a system inside your company,
   - the name or the email address of a member of your organisation.
3. **An owner, an admin or a [Studio approver](../cloud/organisations-and-roles.md#studio-approvers) approves it.** Until then only you and they see it.
   Whoever refuses says why.

It is the same for **each new version** of it. Until that one is approved, the others go on with the one before.

What goes in is a copy. You can go on with your project, or delete it, and the entry in the store stays as it is. Approvals of the business map, and who
gave them, are left out.

| In `documents/` | Everywhere else |
| --- | --- |
| Only email addresses of members and addresses inside your company count. A text for customers may name people | Names of members count too |

The search for secrets and names finds known shapes. It does not understand a text. Read what you put in: everybody in your organisation can see it.

## When there is a newer version

A project that was made from the store remembers from which version. When a newer one is approved, the project says so, with the words of who put it in and
**what is different**. You choose:

- **Take the changes.** What the new version changed comes into your project as a new version of it. What you changed yourself stays.
- **Both changed the same place?** Studio shows both and changes nothing. You can take the rest and keep yours in these places.
- **Leave it.** Your project works as before.

Whoever wrote something in the version of the store counts as an author of your project too. They cannot approve [its release](release.md).

## Take one out

An owner or an admin takes a project out of the store. Nobody finds it any more, and nobody can make a project from it. **Projects that were made from it stay as
they are.** It can come back, or be deleted for good.

## A project that only some people see

Everybody in the organisation can read and use what is in the store. So a version of a [private project](project-members.md) is put there only by somebody who manages the project, and
only after they said that everybody may read it (`ofPrivate`; without it 409 `private_project`). The entry never names the project behind it to people who do not see it.

## In a unit

What somebody puts in from a project of a [unit](units.md) is for the people of that unit. Whoever approves it needs the right to approve releases there too. To bring it to more
people, into a unit above or into the whole organisation, needs `manage` on the project and the same yes as for a private one.

## Limits

| | |
| --- | --- |
| Projects in the store of an organisation | 200, with those that were taken out |
| Approved versions that are kept of each | 30. When another one is approved, the oldest one goes |
| All versions together | 500 MB |

## For developers

- The ready projects are in `packages/agent-spec/ready` and `packages/agent-spec/templates`. After a change, run `bun run docs` in
  `packages/agent-spec`. `@nexgile/agent-spec/app-store` has the list (`READY`), the files (`filesOfReady`), what a page says about a package
  (`summaryOf`) and the search for what is private (`privatePlaces`).
- The routes are in `packages/platform-client/src/schemas/studio-store.ts`, and the service in `apps/platform-api/src/studio/store`.
- Three tables: `studio_store_entries`, `studio_store_versions` and `studio_project_origins` ([database](../cloud/database.md)).
- Who puts in, approves, refuses, takes out, brings back, deletes and uses is in the [audit log](../cloud/audit-log.md), without a text of the project.
