# Skills Library

An organisation's shared skills: a team publishes a skill it wrote in one workspace (how to write migrations here, how
to release, the house style for API errors), an Admin reviews it, and every desktop app and cloud workspace of the
organisation can load it. This page is for support and for the web app's help link. The browser side is
`apps/web/src/specs/skills-library/`, the service is `apps/platform-api/src/skills-library/` (SAG-03, issue #439), and
operating it is [`docs/runbooks/specs-skills-library.md`](../runbooks/specs-skills-library.md).

## Where it is

- **Web app:** **Specs**, then **Skills library** (`/o/<organisation>/specs/skills-library`). Every member sees the
  list, searches it by name or description, and opens a skill's page. The list shows active skills; **Show** lists the
  deprecated ones too. **Skills for** picks which skills it lists: **Coding agents** (the default) or **The Specs
  agent** (`?for=specs`, see [Skills for the Specs agent](#skills-for-the-specs-agent)).
- **Desktop app:** **Settings → Skills → Organisation skills** lists one Skills Library entry per organisation of the
  signed-in Nexgile Cloud account (**Settings → Account**), beside any git repositories of organisation skills.

## Publishing

Each publish is a new version of the skill, named by its folder. A skill may have a display name, such as "Night Report":
the published `SKILL.md` carries the folder's name (`night-report`) instead, and your own file stays as it is. Editors, Admins
and Owners publish; the view-only role cannot.

- **From the desktop app:** open the skill's page (a workspace, folder or personal skill) and press **Publish to
  organisation**. With more than one organisation, pick which. The app packs the folder and sends it with the cloud
  account's sign-in.
- **From a cloud workspace in the web app:** open the skill's page from **Toolkit → Skills** and press **Publish to
  \<organisation\>** (the button carries the organisation's name). A folder skill (in a repository's `.agents/skills`
  or `.nexgile/skills`) is listed while a chat in that repository's folder is open. What an agent suggested and you
  kept with **Save for me** is listed always, as **Global**. It goes to the workspace's own organisation; the
  workspace's runner packs the folder.

The page answers with the version and whether it waits for review, or why it was refused:

| Refusal | What to do |
| --- | --- |
| **bundle_invalid** with a rule | Fix what the rule names: a symbolic link, a path that starts with `/` or uses `..`, no `SKILL.md`, a folder name with other than lower-case letters, digits and dashes, more than 200 files, more than 10 MB, or a file that looks like it holds a secret (the file and line are named, never the value). |
| **bundle_too_large** | The folder is over 10 MB: remove large files. |
| **scan_blocked** | The security scan found high findings and the organisation blocks them: fix the files the list names. |
| **feature_disabled** | The organisation's Skills Library is turned off (the runbook's kill switch). |

## Skills for the Specs agent

A library skill is for **coding agents** (desktop apps and cloud workspaces load it) or for **the Specs agent** of spec
projects (`library_skills.target`, `coding_agent` or `specs_agent`, migration 0139; SSK-4, issue #669). A Specs agent
skill is published from a spec project's **Skills** page (**Publish** on a skill's row) as a one-file bundle
(`SKILL.md`), and its versions say they came from "A spec project's Skills page". The same checks, scan and review apply.
Projects add an approved one with **Add from library** on their Skills page and are told when a newer version is
approved ([skills.md](skills.md#shared-through-the-skills-library)).

- Desktop apps and cloud workspaces never load a Specs agent skill, and a project never lists a coding agent skill.
- A Specs agent skill has no installs and no **For everyone** (the API answers 409 `conflict`, reason
  `specs_agent_skill`); its page says where it is used instead.
- A name is unique in the library across both kinds: publishing a skill whose name a skill of the other kind holds is
  refused (409 `name_taken`, with the other skill's `target`).
- **Deprecate** stops new copies and newer-version notices; the projects' copies stay as they are.

## Skills Nexgile ships

Every organisation created from now on, personal spaces included, starts with one skill in its library:
`nexgile-work-item`, which takes a coding agent through one Specs work item from claiming it to In review
([connect-coding-agents.md](connect-coding-agents.md#the-work-item-skill)). A minute or so after the organisation is
made, version 1 is in the list:

- **Shipped with Nexgile** where a version says where it came from, published and approved by Nexgile (nobody
  reviews it), with the same scan as any version (it has no findings);
- **For everyone**, so every desktop app signed in to the organisation and every cloud workspace loads it.

An Admin or Owner removes it as any other skill: **Deprecate** takes it out of what desktop apps and cloud workspaces
load, and turning **For everyone** off leaves it to the people and workspaces that install it. It is never put back. A
skill of the same name that someone published first is kept as it is. While the organisation's Skills Library is
turned off (the runbook's kill switch), a new organisation gets nothing. Organisations made before the skill existed,
and teams with agents outside Nexgile, download it from **Connect a coding agent** and publish it or put it in their
repository.

## Review

The setting **Admins approve new skills and versions** is on by default. Then a new version is **Waiting for review**
until an Admin or Owner presses **Approve** or **Reject** on the skill's page. The person who published a version
cannot approve it while another Admin or Owner can; in an organisation with a single Admin or Owner, that person may
(the audit log marks it as a self-review). Desktop apps and workspaces keep loading the previous approved version until
the new one is approved.

A skill's page shows every version: who published it and from where, its size and file count, its SHA-256, a
**Download (.tar)** link (a five-minute link), and its security scan report with each finding's severity, rule, file
and line. Members see approved versions; pending and rejected ones only the publisher, Admins and Owners see.

### Who is told

| When | Who | How |
|---|---|---|
| A version waits for a review | every Owner and Admin, except the person who published it | In the app and by email. For each skill once a day while nobody has decided, so somebody who publishes five times in an hour sends one message. The first version after a decision is told at once. |
| It was approved or rejected | the person who published it, unless they did it themselves | In the app. The email is off until they turn it on. |

A message names the skill, the version and the person, and opens the skill's page. It never says what the skill contains.
A version that is approved at once, because the setting is off or because Nexgile published it, sends nothing. Each person
chooses the channels in their [notification settings](../cloud/notifications.md).

**Deprecate this skill** takes it away everywhere: running workspaces stop loading it within minutes, desktop apps at
their next sync, and it cannot be installed again. Its versions stay on the page for the record. A newer version can still
be published; approving it, or a version that still waited for its review, brings the skill back with the installs and
the **For everyone** it had.

## Installing

A coding agent skill loads only once it has an approved version, and only where it is installed (a Specs agent skill
is added by projects instead):

- **For everyone** (Admins and Owners, on the skill's page): every desktop app signed in to the organisation and
  every cloud workspace loads it.
- **In a cloud workspace** (the skill's page, **Installs → Cloud workspaces**): its owner, its editors, and
  organisation Owners and Admins install or uninstall it there. A workspace Viewer cannot.
- **For me** (the person's own desktop apps): **Install for me** on the skill's page in the web app, or in the
  desktop app under the organisation's entry in **Settings → Skills → Organisation skills → Install for me**.

## How it loads

The desktop app and the cloud runner load library skills as organisation skills (source `org`, above workspace,
folder and personal skills), through the same loader as organisation git repositories, from
`<config folder>/org-skills/library-<organisation id>/`.

- **Desktop app:** one entry per organisation of the signed-in cloud account. It syncs at start, every six hours,
  after an **Install for me** change, and on **Sync now**. Signing out of the cloud account stops the library skills
  at once and removes their copies at the next start.
- **Cloud workspace:** its runner syncs at start, every six hours, and within minutes of an approval, a deprecation,
  a For everyone change or an install in that workspace. A stopped workspace picks a change up when it starts.

A failed sync keeps the skills already loaded and shows the error under the entry in **Organisation skills**. A
skills policy on the computer can turn the library off (`skillsPolicy.librarySkills`), and a policy that blocks a
skill's name still blocks it.

## Settings

On the Skills library page, Admins and Owners see **Library settings**:

- **Admins approve new skills and versions**: on by default. When off, a version that passes the scan is approved at
  once.
- **When the scan finds something high**: **Refuse a version with a high finding** (default) or **Keep the version
  and show the report**.

Turning review off or letting high findings in needs an Owner who signed in within the last 10 minutes (the page asks
for a new sign-in otherwise); an Admin may only tighten them. Every change is in the audit log with the old and new
values.
