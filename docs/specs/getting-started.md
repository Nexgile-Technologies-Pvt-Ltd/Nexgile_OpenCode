# Getting started with Specs

Specs is where a team plans features and fixes as written specs: requirements, design and tasks, reviewed and
approved together. This page shows how to start in the web app (SPC-16). Who may do what is in [roles](roles.md);
editing a document together is in [editing](editing.md).

## Open Specs

Sign in, choose the organisation in the switcher at the top, and press **Specs** in the header, beside **Agents**
(`https://<your Nexgile address>/o/<organisation>/specs`). The header marks the product you are in; **Agents** takes
you back to the organisation's workspaces. If your organisation has Specs turned off, the header shows only **Agents**.

The list shows every project you can see, with its key, how many specs it has, your role in it and when something
last changed there, most recent first. A project you were just added to appears without reloading: when you come back
to the tab, or within 30 seconds.

Switching organisation while you are in Specs takes you to the other organisation's Specs. The start page (`/`)
opens the product you last used in your organisation: Specs if you were last in Specs, otherwise Agents. This is
remembered per browser.

## Create a project

You need to be an organisation owner, admin or editor. Organisation viewers can't create projects: ask an admin to
create one or to add you to one.

1. Select **New project**.
2. Type a **name**, up to 120 characters. Specs suggests a **key** from it, for example `NC` for "Nexgile Checkout".
   The key is the short name in the project's addresses and in work item keys (`NC-12`): 2 to 6 capital letters and
   digits, starting with a letter. If another project of the organisation already uses the key, you are told before
   you create the project; choose another one.
3. Add a **description** if you like (up to 2,000 characters).
4. Choose who can see it: **Private** (only the people you add) or **Organisation** (everyone in the organisation can
   view it; you still choose who may edit).
5. Select **Create project**. The project opens, and you are its **Owner**.

You can change the name, key, description and visibility later under **Settings**, **General** (owners and admins).
The key can't change once the project has work items, because their keys use it.

### Start from another project (Copy project)

When your team runs many similar projects, start the next one from a good one. Open the project, select **Copy
project** on its **Specs** tab, and give the copy a name and key (the dialog suggests the project's name with "(copy)"
and its key with a number, `NC2` for `NC`). You need to be an organisation owner, admin or editor, and able to see the
project; your role in the project doesn't matter.

Then tick what to copy; everything is ticked at first:

| Part | What the copy gets |
| --- | --- |
| Product documents | The product documents as they are now, without their history |
| Steering documents | The steering documents the agent follows, with their settings |
| Design documents | The design documents and their categories |
| Feature documents | What each feature of the product does today, without the specs that change it |
| Skills | The agent's skills, with any changes your team made to the writing rules |
| Templates | The templates new documents start from |
| Labels | The work item labels and their colours |
| Phases | The phases, with their dates moved so the first one starts today and the gaps between them kept |
| Settings | The pull request and drift check settings, and the work item statuses |
| Automations | Each automation, **turned off**; once you turn one on it runs as you. One that names something of the old project, such as one of its specs, or that your role can't set up, is left out, and the dialog says how many were |

Never copied: specs, work items, feedback, members, repository connections, comments and document history (each copied
document starts with one version, "Copied from NC"), and knowledge files. You are the copy's only member, as its owner;
add people as for any project. The copy isn't kept in step with the project it came from.

Select **Copy project**. The new project opens when everything was copied. If a part can't be copied (for example
because the copy would pass a limit), the copy stops there: the dialog says which part and why, the parts before it are
in the new project, and **Open** takes you to it. You can copy 10 projects an hour.

## Set up the agent

The agent (**Draft with agent**, **Refine with agent**, **Ask agent** and **Ask the agent**) works on the
organisation's shared AI connection, with the organisation's own key. Until an organisation owner or admin sets one
up, the **Agent** tab of a document and **Ask the agent** show a card that says so instead of the agent's controls.

- **Owners and admins:** open a document of the project, then the **Agent** tab, and select **Set up**. Choose the
  provider, enter its key and models, and select **Save**. The connection is shared with every workspace and becomes
  the organisation's default; the card goes away and the agent is ready, on the same page. The organisation's **AI**
  settings page (`/o/<organisation>/settings/ai`) does the same and more ([organisation-ai.md](../cloud/organisation-ai.md)).
- **Everyone else:** the card says that an organisation owner or admin sets it up, with a link to the AI settings page,
  which you may read. Ask one of them.

How the agent works and what it keeps is in [agent drafting](agent-jobs.md).

## Add people and choose their roles

Open the project, then **Settings**, **Members**. To add someone, start typing their name or email, pick them, choose
a role and select **Add**. Only people who are already in the organisation can be added; organisation owners and
admins also see a link to invite someone new to the organisation.

| Role | Can |
|---|---|
| Owner | everything, including making someone else an owner and archiving the project |
| Admin | everything an editor can, plus approving phases, deleting specs, managing members, connecting repositories and changing the project's settings |
| Editor | create and edit specs, accept or reject suggestions, resolve comments and work on tasks |
| Commenter | read specs, comment and suggest changes, but not edit |
| Viewer | read specs and their history |

**About roles** on the Members tab explains the same in the app. A few rules:

- A project always has at least one owner. To step down as the last owner, make someone else an owner first.
- Organisation owners and admins act as at least Admin on every project, and may also archive and restore it;
  organisation viewers are at most Viewer.
- Only an owner can make someone an owner or change an owner's role.

## Connect a repository

Specs can be exported to and imported from a GitHub repository. Open **Settings**, **Repositories** (owners and
admins), choose one of the organisation's repositories, check the folders for specs (`.nexgile/specs`) and steering
documents (`.nexgile/steering`), and select **Connect**. The list only offers repositories of your organisation's
GitHub installation; if there is none yet, the page links to the organisation's **Git** settings, where an
organisation admin installs the GitHub App first.

## Create a spec

On the project's page, select **New spec** (editors and above), then:

1. Name it, for example "Dark mode toggle". The name becomes the spec's address (`dark-mode-toggle`).
2. Choose **Feature** or **Bug**. For a feature, choose how to start: **Requirements-First** (requirements, then
   design, then tasks), **Design-First** (with a high-level or low-level design) or **Quick Spec**. A bug always starts
   from a description of the bug (the Bugfix flow).
3. Optionally describe it, and pick the connected repository it belongs to.
4. Select **Create spec**. Its page opens with its documents.

The project's list shows each spec's type, flow and where it stands, for example "Waiting for requirements.md
approval", and you can filter it by type and by phase.

Each new document starts from the project's template of its kind. A project's Owners and Admins change them under
**Settings**, **Templates**, and an organisation's Owners and Admins set the ones new projects start with
([templates](templates.md)).

## Archive a project, and restore it

A project you no longer need can be archived: open it, then **Settings**, **General**, and select **Archive project**
(project owners, and organisation owners and admins). The confirmation names the project and the date it will be
deleted, 30 days later. An archived project leaves the Specs home for everyone; nobody can open it, and its key stays
taken.

Until that date, the people who may archive it find it under **Archived** at the bottom of the Specs home, with the date
it will be deleted, and **Restore** brings it back as it was: its specs, documents, work items, members, settings and
connected repositories. After that date it is deleted for good and can't be restored. A restore counts against the
organisation's limit of projects like a new one.

## When something goes wrong

- **"Specs are not available right now"**: the service is busy or down for a moment. Select **Retry**; what you typed
  is kept, and retrying never creates the project or spec twice.
- **"This key is already used in this organisation"**: choose another key.
- **"Page not found"** for a project's address: the project doesn't exist in this organisation, or you are not in it
  and it is private. Ask one of its owners to add you.
