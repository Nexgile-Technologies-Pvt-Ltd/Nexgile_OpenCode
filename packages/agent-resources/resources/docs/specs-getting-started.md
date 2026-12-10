# Getting started with Specs

This page is for Nexgile Specs. It takes you from an empty organisation to a first spec project with its people, a
connected repository and a first requirements document.

**Screens on this page:** the Specs home, **New project**, a project's **Specs** tab, **New spec**, the project's
**Settings** (**General**, **Members**, **Repositories**), and a spec's first document.

Specs is where a team plans features and fixes as written specs: requirements, design and tasks, written together,
reviewed and approved. The tasks become work items that people and coding agents pick up. You use it in the same web
app as Cloud, with the same account and organisation ([Getting started with Cloud](./cloud-getting-started.md) covers
signing up and the organisation).

## Open Specs

Sign in, choose your organisation in the switcher at the top, and open **Specs**. The home lists every project you can
see, with its key, how many specs it has, your role in it and when something last changed there, most recent first. A
project you were just added to appears when you come back to the tab, or within 30 seconds.

From the home you also reach **My work** (the work items assigned to you in every project), the search box and
**Connect a coding agent** ([Coding agents and the MCP endpoint](./specs-mcp.md)).

## Create a project

Organisation owners, admins and editors can create projects. Organisation viewers cannot: ask an admin to create one or
to add you to one.

1. Select **New project**.
2. Type a **name**, up to 120 characters. Specs suggests a **key** from it, for example `NC` for "Nexgile Checkout".
   The key is the project's short name in its addresses and in its work items' keys (`NC-12`): 2 to 6 capital letters
   and digits, starting with a letter. If another project of the organisation already uses it, you are told before
   you create the project.
3. Add a **description** if you like (up to 2,000 characters).
4. Choose who can see it: **Private** (only the people you add) or **Organisation** (everyone in the organisation can
   read it; you still choose who may edit).
5. Select **Create project**. The project opens, and you are its **Owner**.

Owners and admins can change the name, key, description and visibility later in **Settings** > **General**. The key
cannot change once the project has work items, because their keys use it.

## Add people

Open the project, then **Settings** > **Members**. Start typing a name or email, pick the person, choose a role and
select **Add**. Only people already in the organisation can be added; organisation owners and admins also see a link
to invite someone new to the organisation ([Running an organisation](./cloud-admin.md#inviting-people)).

| Role | Can |
|---|---|
| **Owner** | Everything, including making someone else an owner and deleting the project |
| **Admin** | Everything an editor can, and approve phases, delete specs, restore versions, manage members, connect repositories and change the project's settings |
| **Editor** | Create and edit specs, accept or reject suggestions, resolve comments and change work items |
| **Commenter** | Read, comment and suggest changes, but not edit |
| **Viewer** | Read specs, their history and the work items |

- A project always has at least one owner. To step down as the last owner, make someone else an owner first. Only an
  owner can make someone an owner or change an owner's role.
- Organisation owners and admins act as at least Admin on every project. Organisation viewers are at most Viewer.
- A private project you have no role on does not show at all, and its address shows "not found".
- **About roles** on the Members tab says the same in the app.

## Connect a repository

Specs can follow pull requests, export specs to a GitHub repository and import them from it, and its agent can read
the code. Open **Settings** > **Repositories** (owners and admins), choose one of the organisation's repositories,
check the folders for specs (`.nexgile/specs`) and steering documents (`.nexgile/steering`), and select **Connect**.
The list offers only repositories of the organisation's GitHub App installation; if there is none yet, the page links
to the organisation's **Git** settings, where an organisation admin installs the GitHub App first
([Repositories in Cloud](./cloud-repositories.md)).

## Create a spec

On the project's **Specs** tab, select **New spec** (editors and above):

1. Name it, for example "Dark mode toggle". The name becomes the spec's address (`dark-mode-toggle`).
2. Choose **Feature** or **Bug**. For a feature, choose how to start:
   - **Requirements-First**: requirements, then design, then tasks;
   - **Design-First**: design (high level or low level), then requirements, then tasks;
   - **Quick Spec**: requirements, design and tasks with no phases to approve, for small changes.

   A bug always starts from a description of the bug (the Bugfix flow), then design, then tasks.
3. Describe it if you like, and pick the connected repository it belongs to.
4. Select **Create spec**. Its page opens with its documents.

The **Specs** tab shows each spec's type, flow and where it stands, for example "Waiting for requirements.md approval",
and filters by type and phase.

## Write the first requirements document

Open `requirements.md`. Everyone who has it open sees each other's typing and cursors as they type; how editing,
suggestions, comments and versions work is on [Editing specs](./specs-editing.md).

- Write each requirement as a heading with a user story, and its acceptance criteria as a numbered list in EARS form
  ("WHEN a person signs in with a wrong password five times, THE system SHALL lock the account for 15 minutes").
- **Insert EARS criterion** (in the toolbar, the menu beside selected text, or `/` on an empty line of a requirement's
  acceptance criteria) picks one of the six EARS patterns, shows an example and inserts the criterion with the next
  number.
- The checks underline what they find as you type (a criterion that is not EARS, a placeholder left in, a criterion no
  task covers). The **Checks** tab beside the document lists every finding; choosing one selects its text.
- **Draft with agent** writes the document for you as suggestions you accept or reject
  ([The spec agent](./specs-agents.md)).

When the requirements are ready, someone who may approve approves them, and the design phase starts
([Approvals](./specs-approvals.md)). Approving the tasks turns each task into a work item
([Work items](./specs-work-items.md)).

## When something goes wrong

- **"Specs are not available right now"**: the service is busy or down for a moment. Select **Retry**: what you typed
  is kept, and retrying never creates the project or spec twice.
- **"This feature is turned off for now"**: Nexgile turned Specs, or one part of it, off for a while. Check **Help >
  Service status**.
- **"This key is already used in this organisation"**: choose another key.
- **New project is missing**: your organisation role is Viewer. Ask an organisation admin to create the project or
  to change your role.
- **A repository is missing from the list**: the GitHub App is not installed on it. An organisation admin adds it in
  the organisation's **Git** settings.
- Anything else: **Help > Report a problem** ([Get help](./cloud-help.md)).
