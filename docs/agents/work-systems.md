# Systems for issues, pages and tasks

This page says how an administrator connects each system in which teams plan and write down their work, one of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **Texts are Markdown, in both directions.** Headings, lists, tables, code, links and mentions keep their form. The system writes them in its own way, and the connection translates. When a text holds something that Markdown cannot say, such as a picture or a panel, a change of the whole text is refused and the answer names what would be lost. Where an action has the field `mayLose`, `true` allows it. "Add text" only writes something at the end and loses nothing.
- **A text is read [as it was meant](written-files.md#a-text-that-somebody-writes-freely)**, because a model seldom keeps the rules of Markdown: a formula becomes letters, a footnote stands at the end, `•` before some lines makes a list, and `<br>` is a new line. Linear, Trello and ClickUp read Markdown themselves. They get a text by the rules letter for letter as it was written.
- **One piece of work, once.** Each new record carries the number of its attempt, where nobody sees it. When an answer gets lost, the Runtime looks for this number and does not send it again. GitHub, Asana, Trello, ClickUp and Notion have no place for such a number. There the Runtime writes down before the change what is there already, and looks afterwards for what is new.
- **Nobody overwrites a colleague.** When a change follows a read, it carries the version that was read. When somebody was faster, nothing is changed, and the step says so.
- **What somebody writes stays a value.** Quotes, wildcards and words of the search language in a field are looked for as they stand there. They are never a command.
- **The fields that your company has added** come in the field `more`, by their names. A package gets those that it names. How it names them: [fields that a company has added](ready-connections.md#fields-that-a-company-has-added). A choice that does not exist is refused before anything leaves, with the choices that do.
- **Projects, states, labels and lists are chosen in Studio.** With a [connected Runtime](connect-studio.md#the-fields-of-the-company) the field has a button, "Choose from Jira", with what the company has there. [How it works](ready-connections.md#choosing-it-in-studio).
- **A start leaves out what the connection did itself.** Otherwise a workflow that writes a comment would start itself. `alsoOwn: true` takes those too.

## Jira

There are two connections, because a Jira in the cloud and one on your own servers differ in how one signs in and in how a text is written. Their actions and starts are the same, so a package that works with one works with the other after its `app` is changed.

### Jira in the cloud

```yaml
issues:
  kind: app
  settings:
    app: jira
    sign_in: key                                           # or program, area, person
    fields: { site: acme, cloud: 11223344-a1b2-4c3d-9e8f-112233445566 }
  secret: { env: JIRA_TOKEN }
  events: { secret: { env: JIRA_EVENTS } }                 # only for events at once, see below
```

`site` is `acme` in `acme.atlassian.net`. `cloud` is the number of this site, and `https://acme.atlassian.net/_edge/tenant_info` shows it.

| `sign_in` | The secret | Whose work it is |
| --- | --- | --- |
| `key` | An API token with scopes, of a service account | The service account. This is the simplest one for work that belongs to the area |
| `{ program: { client_id } }` | The secret of an OAuth credential of a service account | The service account. The token is a new one every hour |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The secret of an app in the [developer console](https://developer.atlassian.com/console/myapps/) | Whoever agrees on the page of Atlassian |

**A service account.** In [Atlassian Administration](https://admin.atlassian.com), open "Directory", "Service accounts", and make one. Give it a role in the projects where the agents work, as you would for a colleague. Then make "Create credentials": an API token, or OAuth 2.0. Choose the scopes below. A token ends after a year at the latest, and the page of the connection does not know when: write the day down where you keep such days.

**An app.** Its callback address is `https://<address of the Runtime>/connect/callback`. Under "Permissions" add the Jira API with the scopes below. Under "Distribution" share it when people other than you have to agree.

**Its rights** are the scopes of the token. The form of the connection shows those that the chosen actions need, and no others. They only say what the token may do at most. Which projects it sees and whether it may change, delete or comment there is what its role in the project allows.

| What the package does | The scopes |
| --- | --- |
| Reads issues, comments, files, links, work logs, watchers, versions and components | `read:jira-work`, `read:jira-user` |
| Makes and changes issues, with their comments, files, links, work logs and watchers, and sends people a mail about one | `write:jira-work` |
| Reads boards and sprints | `read:board-scope:jira-software`, `read:board-scope.admin:jira-software`, `read:sprint:jira-software`, `read:project:jira`, `read:issue-details:jira`, `read:jql:jira` |
| Makes, changes, starts and closes sprints, and moves issues into one | The same, and `write:sprint:jira-software` |
| Deletes a sprint that has not begun | The same, and `delete:sprint:jira-software` |
| Moves issues to the backlog | `write:board-scope:jira-software` |
| Makes, changes and releases versions, changes a project | `manage:jira-project`. The account administers the project |
| Makes a project | `manage:jira-configuration`. The account administers Jira |

`projects` keeps a connection to some projects: their keys with a comma between them. Every action holds to it. An issue is looked up before anything happens to it, a board only shows what lies in these projects, and what the package asks for elsewhere is refused before it leaves. Without this setting the connection works wherever the account may.

### Jira on your own servers

```yaml
issues:
  kind: app
  settings:
    app: jira-data-center
    sign_in: key
    fields: { host: tools.example.com/jira }               # with its port and its path, when it has them
  secret: { env: JIRA_TOKEN }
```

The key is a personal access token: in Jira, open your picture, "Profile", "Personal access tokens". It may do what its person may, so make a person for the agents. Jira Data Center 11 was read for this. The Runtime needs a way to this address, and Jira needs one to the Runtime when it sends events.

Two things differ from the cloud. A person is the name with which they sign in, and not a number. The connection cannot see from a project alone which issues are below an epic, so it uses the field "Epic Link" that Jira has for it.

### What to know

- **What a project asks for is found out by itself.** Before an issue is made, the connection asks which types the project has and which fields the screen of this type wants. A type that is not there, a field that has to be filled in, or a value that is no choice is refused before anything leaves, and the answer names what is possible. What only a rule of your company knows comes back in the words of that rule.
- **States follow the workflow.** "Read ways to other states" says where an issue can go from here and what each way asks for, such as a resolution. "Move an issue" takes the state, or the name of the way. When the workflow does not lead there, nothing is changed.
- **An answer and a note are two actions.** "Write a comment" writes what everybody sees who sees the issue; in a service project that is the customer. "Write an internal note" works in service projects only and is refused elsewhere, because every project member would read it as a comment.
- **Mentions.** `[@Mia](mention:<number of the person>)` names somebody, and Jira tells them. "Find people" gives the number.
- **The search** needs some seconds or minutes until it knows a new or changed issue. To read an issue that was just made, use its key. `jql` takes a question in Jira's own language. It stays one condition beside the others, so it cannot widen what they allow.
- **Two people at once.** Jira has no way to change an issue only while nobody else has changed it. The connection reads its time of change right before it writes, and refuses when it is another one than the step has read. Between the two lie some milliseconds.
- **Deleting an issue** deletes its parts and comments with it, and Jira has no bin for them. Give a package this action only with an approval.
- **Fields of your own** are named as they stand on the screen of Jira, such as "Story points", or by the name that the connection shows for them. Two fields with one name are never guessed: the step names both. Each value is checked by the kind of its field before anything leaves, so a word that is no choice comes back with the choices there are.
- **Links** are said in the words of your Jira, from either side: "is blocked by" and "blocks" are the same link. Two issues are never linked twice in the same way. When the link is there already, the step says so and gives its number. A page outside is known by its address: linking it again only changes its title and its text.
- **Work logs** take a time as people write it: `2h 30m`, `90m`, `1.5h` or `1d`. How long a day and a week of work are is what your Jira says. A day without a time begins where the person of the account lives. Agents change and delete the work logs of their own account only.
- **A mail about an issue** goes to the people that the step names, and to nobody who may not see the issue. The person who says yes sees every name. Jira sends none to the account itself, and it does not say later whether one was sent: after a lost answer the step asks a person before it goes again.
- **Starts** ask every five minutes for issues, changes, moves and comments, for sprints that began or ended, and for versions that were released. For events at once, an administrator of Jira opens "System", "WebHooks", enters the address that the Console shows, chooses "Issue: created, updated", "Comment: created", "Sprint: started, closed" and "Version: released", and sets a secret of at least 24 characters, the same one as in `events`. An event only says that something is new: what a run gets is always read from Jira. When its search does not know the change yet, the Runtime asks again 4 and 16 seconds after the event, and once more after a minute.
- **How much it takes.** Jira counts points for each call and an hour, and allows 20 changes of one issue in two seconds. When it says that this is too much, the Runtime waits as long as Jira asks for.

### Boards and sprints

- **Boards and sprints** are named as they stand in Jira, or by their number. Every team has a "Sprint 14", so say the board beside the name of a sprint. When a closed sprint and an open one have the same name, a change means the open one.
- **A sprint begins and ends once.** Before it does, a person says yes and sees its issues, its days, where the open ones go, and which other sprint of the board runs already. When one of these changes before the yes counts, nothing happens and they are asked again. Jira cannot open a closed sprint again, and of a closed one only the name and the goal can still change.
- **What is open at the end** goes where `openTo` says: `backlog`, or another sprint that is not closed. The step closes the sprint first and then moves the issues. When something breaks in between, the next try goes on with the second part. The answer names each issue with what became of it.
- **What counts as done** is what stands in the last column of the board, as in Jira, and not the name of a state.
- **Up to 50 issues** go into a sprint, to the backlog or into a new list with one step. Jira takes no more at once.
- **A board of a team without sprints** (Kanban) has none, and the step says so.
- **A plan of a sprint with 40 issues** takes about eight calls: finding the board, its backlog, making the sprint, and moving the issues.

### Many issues at once

"Make up to 50 issues" looks at each one before the first is made. Those that are right are made, and each of the others comes back with its place in the list and the reason. When a step goes again with the corrected list in the same run, the ones that are there are given back, and only the missing ones are made. After a lost answer the connection finds its own mark at each issue, and none is made twice.

### Versions and projects

- **To release a version** needs a yes from a person, who sees what is still open in it. `openTo` moves that to another version. "Take the release of a version back" opens it again; the issues that were moved stay where they are.
- **A new project** is made from a kind that Jira offers: `scrum`, `kanban`, and more of them in the cloud and with Jira Service Management. Only somebody who administers Jira can do it, and nobody can delete it from here. A person says yes first.
- **Changing who leads a project** needs a yes too, because it changes who may decide there.

### One sprint, from beginning to end

The ready project **Plan a sprint** in the [app store](app-store.md) has two flows, for Jira in the cloud and for your own. Somebody names the board, the sprint, its goal, how many points the team takes on, and the first day.

- **Which issues may go in** says a table: no issue with a flag, none without a size, and none above 8 points. What stands in the sprint already counts too.
- **Which of them the goal needs** is found by an agent, from at most 100 issues at the top of the backlog. It has no tools, and code adds up the points and takes no more than fits. An issue that is not in the backlog is left out, whatever the agent says.
- **The product owner starts it.** They see what is in it, when it begins and ends, and which other sprint of the board runs. When somebody starts another one before the yes counts, nothing begins and they are asked again.
- **The second flow ends it.** It says before the yes which issues are open and where they go: into the next sprint, or back to the backlog. Afterwards an agent writes two or three sentences, and code writes the numbers. When the agent says nothing that can be used, the page comes with the numbers alone.

| When | What happens |
| --- | --- |
| Jira has no board with this name, or several, or it is a Kanban board | Nothing is changed. The end of the run says so |
| Another sprint of the board runs | The new one is filled and stays planned. Nobody is asked, and the end names the one that has to end first |
| The product owner says no | It stays planned. The issues go back into the backlog with one press on the page of the run, after a yes |
| The same flow runs once more for a sprint that is planned | It gets only what still fits |

Until a sprint with 40 issues is filled, a run asks Jira 12 times. Your own Jira is asked once more on the first run of a day, because each has its own fields for sizes and epics.

To take it into use:

1. Switch on `connections`, `files` and `flows` for the area, and connect Jira with the name `jira`. For your own Jira, write `app: jira-data-center` in `connections.yaml`.
2. Press "Use it" in the app store, and put the roles of your company in the place of `role:product-team`, `role:product-owner` and `role:team-lead`, also in `policies/sprints.cedar`.
3. Write in `documents/how-we-plan-sprints.md` how your team plans, and change the 8 points in `ontology/rules/may-go-in.yaml` when your team cuts its work in another way.

### What has no way back, and why

Every other action that changes something can be taken back from the page of the run.

| Action | Why not |
| --- | --- |
| Change a sprint, Change a version, Change a project, Change a work log of the connection | The answer holds what stood there `before`. The same action writes it again, but meanwhile somebody may have changed it, so a person decides |
| Change an issue, Move an issue to another state | They change many things at once or follow the workflow, which often has no way back. What stood there is in the history of the issue in Jira |
| Move issues to a sprint, Move issues to the backlog | Each of them can have been in another sprint. The same actions bring them back |
| Start a sprint, Close a sprint | Jira opens no sprint again and stops none that has begun |
| Delete an issue, Delete a comment, Delete a file of an issue, Delete a sprint that has not begun, Delete a work log of the connection | Jira gives none of them back to a program |
| Remove a link | It can be made again with the same words, under another number |
| Make up to 50 issues | Each of them can be deleted, and whoever does that decides for each one, because people may have written there |
| Make a version, Make a project | Other work may hang on them. In Jira an administrator can delete them, and a version can be put away with "Change a version" |
| Take the release of a version back | "Release a version" releases it again, with a yes |
| Send people a mail about an issue | A mail is out |

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The token is over, or somebody has taken it away | Make a new one and enter it on the page of the connection |
| It needs the right "Make and change issues" | The scope is missing in the token, or the role of the account in this project does not allow it | Look at the scopes first, then at "Project settings", "People" |
| The system does not have this | There is no such issue, or the account may not see it. Jira does not say which | Look at the project with the account of the agents |
| The project has no type "…" | The type has another name there. The answer has the names | Change the package, or use a table that gives each project its type |
| From the state "…", nobody can move this issue to "…" | The workflow does not lead there | Go through the states that the answer names |
| It has changed since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |
| The board "…" is without sprints | It is a Kanban board, or the team has turned sprints off | Name another board, or turn sprints on in its settings |
| The sprint "…" is closed | Somebody has closed it meanwhile, in Jira or with another run | Take the next one. A closed one stays as it is |
| The account needs the right "…" | The token may do it, and the role in this project may not. The words are those of the page "Permissions" in Jira | Ask an administrator of the project for this one right |

## Confluence

As with Jira there are two connections, `confluence` for the cloud and `confluence-data-center` for your own servers, with the same actions and starts, up to five that your own servers offer to no program ([below](#what-your-own-servers-offer-to-no-program)). If your company has both Jira and Confluence, each needs a connection of its own.

### Confluence in the cloud

```yaml
wiki:
  kind: app
  settings:
    app: confluence
    sign_in: key                                           # or program, area, person
    fields: { site: acme, cloud: 11223344-a1b2-4c3d-9e8f-112233445566 }
  secret: { env: CONFLUENCE_TOKEN }
```

The fields and the ways to sign in are the ones of [Jira in the cloud](#jira-in-the-cloud): a service account with an API token or with OAuth 2.0, or an app on whose page somebody agrees. The API to add under "Permissions" is the one of Confluence, and its scopes are the ones under "Granular scopes".

| What the package does | The scopes it needs |
| --- | --- |
| Reads pages | `read:page:confluence`, `read:space:confluence`, `read:user:confluence` |
| Searches, and starts by itself | also `read:content-details:confluence` |
| Makes and changes pages | also `write:page:confluence`; `delete:page:confluence` for the trash |
| Comments | `read:comment:confluence`, `write:comment:confluence`, `delete:comment:confluence` |
| Labels | `read:label:confluence`, `write:label:confluence` |
| Files | `read:attachment:confluence`, `write:attachment:confluence`, `delete:attachment:confluence` |
| Reads, makes and changes blog posts, reads versions and goes back to one, writes properties | The ones for pages |
| Shows the pages of a space as a tree, moves a page | also `read:folder:confluence` |
| Makes and changes spaces | `write:space:confluence`, `read:space-details:confluence`, `write:space.permission:confluence` |
| Reads and changes who may open a page | also `read:group:confluence`, `read:folder:confluence` |
| Copies pages | also `read:content.metadata:confluence`, `read:folder:confluence` |
| Makes a page from a template | also `read:template:confluence` |

The page of the connection names those that the allowed actions need. What the account may do in a space is decided there, under "Space settings", "Users".

**Files** do not lie at Confluence itself. It answers with a link to `api.media.atlassian.com`, and the Runtime fetches the file there, without its sign-in. A firewall in front of the Runtime has to allow this address beside `api.atlassian.com` and `auth.atlassian.com`.

### Confluence on your own servers

```yaml
wiki:
  kind: app
  settings:
    app: confluence-data-center
    sign_in: key
    fields: { host: tools.example.com/confluence }         # with its port and its path, when it has them
  secret: { env: CONFLUENCE_TOKEN }
  events: { secret: { env: CONFLUENCE_EVENTS } }           # only for events at once, see below
```

The key is a personal access token of a person that you make for the agents: your picture, "Settings", "Personal access tokens". "Find people" needs Confluence 9 or later, and an administrator can close the list of the users for others. Then the action is refused, and a package has to know the numbers of the people.

#### What your own servers offer to no program

Confluence Data Center 10.2 was read for this on 31 December 2026 ([its interface](https://developer.atlassian.com/server/confluence/rest/v10223/intro/)). It has no call for five things, so `confluence-data-center` does not have these actions. Whoever names one in a package or in the settings reads why, and the page of the connection lists them:

- `settle-note` and `open-note-again`: a note in the text is settled in the browser.
- `copy-page`: read the page and make a new one with its text.
- `find-templates` and `make-page-from-template`: make a page from a text.

A page can be moved below another one there, and neither beside one nor into another space.

### What to know

- **A title is there once in a space.** When it is taken, no page is made and the step says so. "Find pages" shows the one that is there.
- **A change never overwrites a colleague.** Each change is a new version with the next number, and Confluence itself refuses it when somebody else has taken that number. Every version stays. The note of the version ends with the number of the attempt in square brackets.
- **What does not change stays as it is, letter by letter.** "Change a page" takes the whole text in `text`, a line for the end in `addText`, or one piece in `oldText` with `newText`. The new text is laid beside the old one, and only what reads otherwise is written anew: one entry of a list, one cell of a table, a few words. Colours, columns, macros of other vendors and remarks at some words stay.
- **What Markdown cannot say** stands in the text as a sign in double braces, and keeps its place as long as the sign stays there. A box is written as `> [!NOTE]`, a part that opens as `<details><summary>…</summary>`, a task as `- [ ]`. When a sign is missing in the new text, the change is refused and names what would go, until the package says `mayLose: true`.
- **Trash.** "Move a page to the trash" can be taken back with "Bring a page back". A page that lies in the trash already is not deleted once more, because Confluence would then remove it for good.
- **Comments** come with their answers, those at some words of the page too, with these words in `about`. An answer has to stand at the page that the step names. In the cloud each comment costs a call, so one read gives at most 80 and says when there are more. Ask for the newest first when a page has many.
- **Mentions** are written as in Jira: `[@Mia](mention:<number of the person>)`.
- **The search** needs some seconds or minutes until it knows a new or changed page. A page that was just made is read by its number. `cql` takes a question in Confluence's own language and stays one condition beside the others.
- **Approvals.** A space can want an approval before a page is published. Confluence then refuses the change, and no other right helps.
- **Files** go up to [as much as the area takes](files.md#how-large-files-can-be): 50 MB as it comes, and up to 100 MB. A second file with the same name is refused; "Replace a file" makes a new version of the one that is there.
- **Starts** ask every five minutes for new pages, changed pages, new blog posts, new comments, and notes that wait in the text. Confluence in the cloud sends events only to apps that are installed in it, so there it stays with asking. On your own servers an administrator opens "General configuration", "Webhooks", enters the address that the Console shows, chooses "Page created", "Page updated", "Blog created" and "Comment created", and sets a secret of at least 24 characters, the same one as in `events`.

### Spaces and blog posts

- **A new space** needs a yes from a person, because a whole team works with it. It is open to everybody whom Confluence lets into a new one, or with `isPrivate` only to the account of the connection. No agent can delete a space: an administrator does it in Confluence.
- **The pages of a space** come in the order in which they stand there, each with its `level` and the number of the page above it. `levels` takes only the upper ones, and `below` begins at one page. One read gives at most 1,000, so read a larger space part by part.
- **Blog posts** are written like pages, stand in a space, and have a trash too. "Find pages and posts by label" finds both.
- **An archived space** can be read, and Confluence refuses every change in it.

### Versions

- **"Compare two versions of a page"** gives the lines that are new and the ones that are gone, with one line beside each, and how many there are. Without `with`, the version of now stands beside the one that you name.
- **"Go back to a version"** makes a new version with the text and the title of the old one, and a note that says so. Nothing is lost, so going back once more is possible too. A person says yes first and sees both versions beside each other.

### Who may open a page

- **Every change waits for a yes**, and the person reads the names before and after. The account of the connection stays on both lists, or nobody could take the change back from here.
- **People** are named by their numbers, groups as `group:Finance`. Whoever may change a page may open it.
- **"Open a page again"** opens it to everybody who may see the space. What stands below a closed page stays closed, and the step names the page that closes it.
- **No page leaves what closes it by accident.** A page below a closed one can be moved or copied elsewhere only after it has names of its own, because more people could open it there.
- **An agent with the own account of a person** sees what this person may open, and nothing else. A page that they may not read is not there for it, neither in a search nor in a list, a version, a note or a start. With one account for all, everybody whom the agent answers gets what this account may read, so give it only the spaces that all of them may see.

### Notes, properties, copies and templates

- **A note in the text** stands at some words, which come in `about`. "Read the notes in the text of a page" gives the open ones with their answers, `alsoSettled` the others too. To answer a settled one, open it again first.
- **A property** is a value of up to 32 KB that Confluence keeps beside a page and shows to nobody. Programs use it, for example to write down who has checked a page. Do not put a secret there: whoever may read the page may read it over the interface.
- **A copy** has the files, the labels, the properties and the names of who may open it. With `alsoBelow` everything below comes with it, up to 500 pages, and `prefix` stands before each title, because a space has each title once. Confluence makes such a copy one page after the other. The step waits, and when it takes longer, the run looks again later and does not begin a second copy.
- **A page from a template** gets a value for each field that "Find templates" names. When one is missing or a choice is not offered, nothing is made.

### What has no way back, and why

| Action | Why not |
| --- | --- |
| Change a page, Change a blog post, Go back to a version | Meanwhile somebody may have written there. Every version stays, and "Go back to a version" brings one back, after a yes |
| Make a space, Change a space | People work there at once. An administrator can archive or delete a space in Confluence |
| Add labels to a page, Take a label from a page | One undoes the other, and nobody knows which labels were there before |
| Delete a comment, Replace a file, Delete a file of a page | Confluence gives none of them back to a program |

### What is not possible

- **Whiteboards and databases.** Confluence has no open interface that writes into them. "List the pages of a space" leaves them out.
- **The record of the site** (who has looked at what). Atlassian offers it only with some plans, and to an administrator of the organisation. This connection does not read it.
- **Deleting a space, and emptying the trash.** Both are for good.

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The token is over, or somebody has taken it away | Make a new one and enter it on the page of the connection |
| It needs the right "Make and change pages" | The scope is missing in the token, or the account may only read this space. The cloud says "Not Found" for both | Look at the scopes first, then at the users of the space |
| The system does not have this | There is no such page, or the account may not see it | Look at the page with the account of the agents, also at its restrictions |
| A page already exists with the same title | The title is taken in this space | Take another one, or change the page that is there |
| The page has version … by now | A colleague was faster | Nothing. The step can read it again and decide anew |
| There is no space "…" | The key is another one. It stands in the address of the space | "Find spaces" gives the keys |
| "…" is closed, because it stands below "…" | In the new place more people could open it | Say first who may open the page itself, with "Restrict a page" |
| Confluence took the names, and does not show them all yet | A site with many people needs a moment | Nothing. The run looks again |
| Nothing stands for "Customer" | A field of the template has no value | "Find templates" names the fields and their choices |

## GitHub

### Three ways to sign in

```yaml
code:
  kind: app
  settings:
    app: github
    sign_in: key
    actions: [find-issues, read-issue, make-issue, write-comment]
    only: { make-issue: { repo: [acme/shop] } }            # agents make issues in this repository and in no other one
  secret: { env: GITHUB_TOKEN }
  events: { secret: { env: GITHUB_EVENTS } }               # only for events at once, see below
```

- **A token** is the quickest way. Take a **fine-grained** one of an account that belongs to the work, choose the organisation as its "Resource owner", the repositories that agents may see, and the rights below. The organisation may have to approve it. The Runtime sees the repositories of this one organisation then.
- **An app that is installed** works as itself, and nobody's account is behind it. Its comments have the name of the app. In the organisation, open "Settings", "Developer settings", "GitHub Apps", make a new one without a webhook, and give it the rights below. "Generate a private key" gives you a file, which is the `secret`. Then install the app for the repositories that agents may see. The address of the page of the installation ends with its number.

  ```yaml
  sign_in: { certificate: { client_id: Iv23liexample, user: "12345678" } }
  secret: { file: /run/secrets/github-key }
  ```

- **The own account of each person**, or one account to which an administrator agrees: the same app, with the address `https://<address of the Runtime>/connect/callback` as its "Callback URL", `client_id` and a client secret. Then agents see and do only what the person may, and never more than the app.

| What the package does | The right of the token or the app |
| --- | --- |
| Finds repositories and people | "Metadata": read. Every token has it |
| Reads issues and comments | "Issues": read |
| Makes and changes issues, writes comments | "Issues": read and write |
| Reads files, branches and commits, or writes them | "Contents": read, or read and write |
| Reads pull requests, their changes and reviews | "Pull requests": read, and "Issues": read |
| Makes and changes pull requests, comments at their lines | "Pull requests": read and write, "Contents": read, and "Issues": read and write for labels and people |
| Sees whether the checks pass | also "Checks" and "Commit statuses": read |
| Reads releases and their files | "Contents": read |
| Writes release notes, makes a draft of a release, adds files to it and publishes it | "Contents": read and write |
| Reads the runs of workflows, their logs and the files that they have made | "Actions": read |
| Starts a workflow, runs one again, stops one | "Actions": read and write |
| Searches in the code and for commits | "Contents": read |
| Makes labels and milestones, locks an issue | "Issues": read and write |
| Makes a repository, changes its description, its website and its topics | "Administration": read and write. A token needs "All repositories" for a new one |
| Reads discussions, or begins one, writes in it and closes it | "Discussions": read, or read and write |
| Reads projects, or puts issues into them and changes their fields | "Projects" of the organisation: read, or read and write. A fine-grained token reaches the projects of an organisation only, not those of a person |

GitHub does not tell the Runtime which rights a token has. A missing one shows when an action needs it, and the step then says which one it is.

### Your own GitHub Enterprise Server

The same connection works with a server that your company runs itself. Name its host, and everything goes there and nothing to github.com:

```yaml
settings:
  app: github
  sign_in: key                                           # or the app that is installed, or each person, as above
  fields:
    host: github.example.com                             # the name alone, without "https://" and without a path
    storage: storage.example.com:9000                    # only when agents read logs and files of workflow runs
```

- **Make the token or the app on the server**: the page of the connection leads to the right place there. One from github.com does not work on it.
- **`storage`** is the place that you have set up on the server for GitHub Actions, such as a bucket or an account for blobs. A log and a file of a run lie there, and the server only gives a link to it. The Runtime follows such a link only to the host that stands here, and sends no sign-in with it. Without `storage`, everything but logs and files of runs works.
- **A server inside of your network** has to be named by whoever runs the Runtime before a page can save the connection: `connectionHosts: [github.example.com, storage.example.com]` of the area ([connections.md](connections.md#what-a-page-may-not-do)). When its certificate comes from an authority of your own, the Runtime has to know that one: `NODE_EXTRA_CA_CERTS` ([runtime.md](runtime.md)).
- **Packages do not change.** Actions, inputs and outputs are the same, so a package that works with github.com works with the server.

A server knows what its version knows. Nobody has to say which one it is: the Runtime asks, and when the server does not know a part of a question, it asks once more without this part. What cannot be left out is refused, with the words of the server and before anything is written.

| | github.com | Server 3.22 and later | 3.21 | 3.19 and 3.20 |
| --- | --- | --- | --- | --- |
| Status of an issue | yes | no server has it. Reading gives none, and a step that sets one is refused | as beside it | as beside it |
| Fields that the organisation has added to its issues | yes | yes | no: reading leaves them out, a step that sets one is refused | no |
| Start "An issue was changed" with these fields | yes | yes. Which options of a list were added or removed from 3.23 on | without them | without them |
| `query` for the entries of a project | yes | yes | yes | from 3.20 on. 3.19 refuses it |
| Everything else in the list of actions | yes | yes | yes | yes |

This was held against what GitHub has published for the versions 3.19 to 3.23, and tried with a made-up server that plays 3.19, 3.21, 3.22 and 3.23. It was not tried with a real one. An older version is no longer looked after by GitHub, and nobody has looked at it here. A company whose address ends in `ghe.com` ("data residency") is neither the one nor the other: this connection does not take it.

### Where agents may write

A program that can write into a repository could write into its main branch, or into a file that GitHub runs by itself. The rights of a token do not tell these apart, so the connection does:

- **Branches.** Agents write only into branches whose name begins with `agent/`. The main branch, and every branch of a person, is refused.
- **Workflows.** Files in `.github/workflows` are closed, in every branch, because GitHub runs them with secrets of the repository.
- **Secrets.** A file that holds something that looks like a key or a token is not written, and the step names its line.
- **To merge a pull request and to approve one** stays with people. There is no action for it, and no setting that opens it. The reason: a text that somebody else has written, such as an issue or a file, can lead an agent astray. Then the worst that it can do is a proposal that a person turns down. Changing who may do what, the secrets of a repository and the protection of a branch are missing for the same reason.
- **A workflow starts only after a person has said yes.** It runs a program with the secrets of the repository, and what it does stands in its file: it may merge, publish or send something out. The same holds for running all of a workflow again. To run again only what has failed needs no yes, because somebody has started it with these very lines before. To let a run go on that waits for the approval of a person is a thing for people, and there is no action for it.
- **A release goes out only after a person has said yes.** An agent makes a draft, which only those see who may write there. The person sees the text, each file with its size and its sum, the tag and the commit. Whatever somebody changes after that is seen by the next question. A published release stays as it is: an agent does not change it, delete it, or put another file into it.
- **Orders to other programs.** In many repositories a program merges when a comment says `/merge` or a label says "automerge". A text with a line like this is refused, and so is such a label at a pull request. If a program of yours listens to other words, let it take them from people only.
- **What a repository is stays with people.** An agent makes a private repository by itself, and a public one only after a person has said yes. There is no action that gives a repository another name, another main branch or other rights, that shows a private one to everybody, or that archives or deletes one.

The step is refused before GitHub is asked. Two fields of the connection open more:

```yaml
settings:
  app: github
  fields:
    branches: agent/ docs/ next                            # what ends with "/" or "*" is the beginning of a name
    workflows: .github/workflows/docs.yml                  # each file by its whole name
```

`branches` stands in place of `agent/`, so name that one too when it should go on. The main branch is open only when its whole name stands there: `*` and `ma*` do not open it. For a workflow file GitHub also wants a right of its own, "Workflows": read and write.

A package from before 30 December 2026 uses version 1 of "Write a file" and "Delete a file", which may write into the main branch. It goes on as before while `branches` is empty, except that workflow files are closed for it as well. As soon as something stands in `branches`, it holds for these packages too.

### What to know

- **A repository and a number name an issue**: `repo: acme/shop`, `issue: 12`. Which repositories an action may change, the settings say with `only`.
- **The role counts beside the rights.** Everybody who may read a repository can make an issue and comment there. Labels, people, a milestone, a type, a status and fields need the role "Triage". GitHub does not refuse them without it, it leaves them out and says that all is well. So the Runtime looks at the role first, and refuses what would be left out. For an installed app GitHub does not say the role; there the step says afterwards what is missing.
- **Labels, types, statuses and milestones have to be there.** GitHub would make a new label out of a typing mistake. "See the labels, types and states of a repository" gives those that exist.
- **The search** wants to know where: up to six `repos`, or all of an `owner`. Otherwise it would find everything that is public. It knows a new or changed issue after some seconds or minutes, gives the first 1,000, and can be asked 30 times in a minute. A question about one repository without words needs no search and is right at once. `query` takes [the language of GitHub](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests) and stays one condition beside the others.
- **Mentions** are `[Mia](mention:<name>)`, with the name with which somebody signs in, and `[the team](mention:<organisation>/<team>)`. GitHub gives them back as `@mia`.
- **GitHub keeps no mark of ours.** Before a new issue or comment the Runtime writes down what the newest one is. When the answer gets lost, it looks for one that is newer, by its own account, with the same words. Everything else that it changes is found by what is there afterwards.
- **A comment counts as a change of its issue** at GitHub. So a change that rests on an older read is refused when somebody has only commented.
- **Files.** Each write is a commit in the branch that the step names. When the branch takes changes by pull request only, GitHub refuses it. A read gives the text of a file, and the file itself up to 50 MB.
- **A commit with several files** takes up to 100 of them, new ones, changed ones and those that go away, and the branch gets all of them or none. When somebody else has written into the branch in the meantime, the step is refused and says so, and nothing is laid over the work of others.
- **A repository that got another name** is still found by its old one. The answer of the step then names the new one. When the old name leads to another owner, the step is refused.
- **Pull requests.** An agent makes one, also as a draft, changes it, asks for a review, comments at single lines, answers there, and takes in what has come into its target since. "Read the reviews of a pull request" gives the number of each comment, and says whether somebody has settled the talk. A review of an agent is always a comment. For a second pull request between the same two branches, the step says which one is open already.
- **A comment stands at a line that the pull request shows**: a changed one, or one of the three around it. For another line the step is refused, and names those that can be taken.
- **Releases.** GitHub writes the notes "from the merged work" since the last release, and changes nothing by it. The draft holds to a commit, so what comes into the main branch later is not in it. GitHub makes the tag when the release is published. A tag that is there already belongs to its commit, and one with the name of a branch is refused. A file may have up to 100 MB where [the area takes it](files.md#how-large-files-can-be), and a release takes the name of each file once.
- **Runs of workflows.** "Read a workflow run" gives its jobs, the step at which each has failed, and the end of the log of the first jobs that have failed: up to 64 KB each, with the lines as they stand there. A log and a file of a run lie at another address of GitHub, which gets no sign-in of yours. GitHub keeps them for 90 days when nobody has said something else; after that the step says that they are gone.
- **To start a workflow**, its file needs `on: workflow_dispatch`, and the main branch has to have it. GitHub refuses an input that is missing or that the file does not know, and the step says which one. It gives the number of the run, with which the next step can ask how it went. GitHub starts it with the file that stands in the branch that the step names.
- **The search in the code** looks through the main branch only, through files of up to 384 KB, and gives the lines around the words. It can be asked 10 times in a minute. It knows a new file after some minutes, and no file of a repository in which nobody has searched or worked for a year. "Find files" and "Read a file" see everything at once.
- **Milestones** have a day and not a time. GitHub allows a title once in each repository, whether it is open or closed. "Change or close a milestone" leaves the issues in it as they are.
- **A locked issue** takes comments only from those who may write in the repository. The account of an agent can have this role, so an agent can still comment there when it has it.
- **Discussions** have to be switched on in the settings of the repository. An answer to an answer stands beside it: GitHub has only two levels. Which comment is *the* answer, a person marks.
- **Projects** belong to an organisation or a person and not to a repository: `project: acme/3`, or the address of the project. "Read a project" gives its fields and their choices. A step changes text, numbers, days, single choices and iterations. Title, people, labels and milestone belong to the issue: change them there, and the project shows them. With `was`, a field is changed only while this value still stands in it. To take something out of a project loses what stood in its fields there, so a person has to say yes first.
- **Starts** ask every five minutes: a new issue, a changed one, one that was closed or opened again, a new comment, a new pull request, a review, new commits in a branch, a workflow run that failed, a release that was published. What the account of the connection has done itself starts nothing, so that an agent does not begin work because of its own. `alsoOwn: true` opens this, for example for the tests of the agent's own branch. A new value of a status alone starts nothing: GitHub writes it into no history, so nobody could ask for one that was missed.
- **A review starts work** also when somebody only answers a remark at a line. `onlyOwn: true` keeps to the pull requests that the account of the connection has made. A run that is repeated and fails again counts as a new failure.
- **When GitHub should tell at once**, open "Settings", "Webhooks" of the repository, enter the address that the Console shows, choose **`application/json`** as "Content type", the same secret as in `events` with at least 24 characters, and as events those of your starts: "Issues", "Issue comments", "Pull requests", "Pull request reviews", "Pushes", "Workflow runs", "Releases".

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The token is over, or somebody has taken it away. For an app: another key, or a clock that goes wrong | Make a new one and enter it on the page of the connection |
| It needs the right "Make and change issues" | The token or the app does not have it. GitHub says "Not Found" for a file or an issue that the account may see and not change | Add the right. For an app, an owner of the organisation has to accept it on the page of the installation |
| The account may not set "labels" in … | It may only read this repository | Give it the role "Triage" there, or leave the field out |
| The settings let an agent write only to these branches: … | The branch is not one of those that this connection opens | Let the package work in a branch below `agent/`. Or name the branch in `branches` of the connection |
| "text" holds the line "/merge" … | A program that listens there could merge because of it | Nothing. A person merges |
| "main" and "agent/…" have changed the same lines | GitHub cannot put them together by itself | Let the agent write what shall stand there into its branch, or do it yourself |
| … is published, and others may have read or installed it already | An agent changes only the draft of a release | Change it at GitHub yourself, or let the agent make a new one |
| Workflow does not have 'workflow_dispatch' trigger | Its file does not say that somebody may start it | Add `on: workflow_dispatch` to the file, in the main branch |
| … has no discussions | They are switched off in this repository | Switch them on: "Settings", "Features" of the repository |
| There is no project "acme/3", or the account may not see it | The number is another one, it is private, or the token has no right for projects | "Find projects" gives those that the account sees. A project has a list of people of its own under "Settings", "Manage access" |
| "…" belongs to the issue or the pull request | This column of the project shows something of the issue | Change the issue |
| … belongs to the workflows that GitHub runs by itself | Such a file gets the secrets of the repository | Let a person change it. Or name the file in `workflows` of the connection |
| The system does not have this | There is no such repository, issue or file, or the token was not given this repository | Look at the repositories of the token or of the installation |
| Somebody has changed this issue since it was read | A colleague was faster, or has commented | Nothing. The step can read it again and decide anew |
| The app is not installed there any more | Somebody has removed the installation, or its number is wrong | Install it again, and write down the new number |
| It takes no more calls for now | 30 searches, 10 searches in the code or 80 changes in a minute, or the calls of an hour are used up | Nothing. The Runtime waits until GitHub takes calls again |

## Linear

### Three ways to sign in

```yaml
issues:
  kind: app
  settings:
    app: linear
    sign_in: key
    actions: [find-issues, read-issue, make-issue, write-comment]
    only: { make-issue: { team: [ENG] } }                  # agents make issues in this team and in no other one
  secret: { env: LINEAR_KEY }
  events: { secret: { env: LINEAR_EVENTS } }               # only for events at once, see below
```

- **A personal API key** is the quickest way. In Linear, open "Settings", "Security & access", and make one of an account that belongs to the work. There you also choose what it may do ("Read", "Write", "Create issues", "Create comments") and which teams it sees. Whether members may make such keys, an administrator decides under "Settings", "Administration", "API".
- **An application as itself**, with nobody's account behind it: under "Settings", "Administration", "API", make an OAuth application and turn on "Client credentials". Its comments have the name of the application. It sees all public teams.

  ```yaml
  sign_in: { program: { client_id: "…" } }
  secret: { env: LINEAR_CLIENT_SECRET }
  ```

- **The own account of each person**, or one account to which an administrator agrees: the same application, with the address `https://<address of the Runtime>/connect/callback` as its callback URL, `client_id` and its secret. Then agents see and do only what the person may.

| What the package does | The right |
| --- | --- |
| Finds and reads issues, comments, projects, cycles, people and files | `read` |
| Makes issues and changes them, adds links | `issues:create`, or `write` |
| Writes comments | `comments:create`, or `write` |
| Deletes, restores, and relates issues to each other | `write` |

Linear does not tell the Runtime which rights a key has. A missing one shows when an action needs it. For an application the form of the connection shows them.

### What to know

- **A team** is named by its key or its name, an issue by its key: `team: ENG`, `issue: ENG-12`. An issue that goes to another team gets a new key. The old one still finds it, and `id` stays the same.
- **States, labels, projects and cycles belong to a team**, and they are named as they stand in Linear. "See the states, labels, projects and cycles of a team" gives them. A name that is not there is refused before anything leaves, with the names that are. `stage` says in every team how far an issue is: `triage`, `backlog`, `open`, `doing`, `done`, `canceled`.
- **A group of labels allows one of them.** A new label of the group takes the place of the one before, and the step says so.
- **The size** goes to the nearest one that the team knows: from 7 comes 8. The step says which one Linear has taken.
- **Mentions** are `[Mia](mention:<name>)`, with their name in Linear or their mail address. They get a message from Linear, as when a person mentions them. Somebody who has left the company is refused. Issues that they still have can be found.
- **The trash.** A deleted issue stays there for 30 days, and "Take an issue out of the trash" brings it back. A deleted comment does not come back.
- **The search** by `words` looks into titles, texts and comments, and knows something new after a short time. Every other field needs no search and is right at once.
- **Each new issue, comment, link and relation has a number that the Runtime has made.** When an answer gets lost, it looks for this number, also in the trash and in another team.
- **Files** in an issue or a comment are read with the action "Read a file", by their link.
- **Starts** ask every five minutes: a new issue, a changed one, one that went into another state, a new comment. Linear writes no history in the first three minutes of an issue, so a change in this time belongs to the new issue. When Linear should tell at once, open "Settings", "Administration", "API", "Webhooks", make one with the address that the Console shows and with "Issues" and "Comments", and enter its signing secret as `events`. A webhook for all public teams hears nothing of a private one: that team needs its own.

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The key is over or was taken away. A key is entered as it is, without "Bearer" | Make a new one and enter it on the page of the connection |
| It needs the right "Change what the account may change" | The key or the application does not have it | Make a key with this right, or agree again |
| There is no team "…" here | The name is another one, or the team is private and the account is no member | Look at "Find teams", or take the account into the team |
| The team … has no state "…" | The states of this team have other names | Take one of those that the step names |
| Somebody has changed this issue since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |
| It takes no more calls for now | 2,500 calls in an hour with a key, 5,000 with an application | Nothing. The Runtime waits until Linear takes calls again |

## Asana

### Two ways to sign in

```yaml
tasks:
  kind: app
  settings:
    app: asana
    sign_in: key
    fields: { workspace: "1208000000000001" }
    actions: [find-tasks, read-task, make-task, write-comment]
    only: { make-task: { project: [Website] } }            # agents make tasks in this project and in no other one
  secret: { env: ASANA_TOKEN }
```

- **A personal access token** is the quickest way. Open [the developer console of Asana](https://app.asana.com/0/my-apps), press "Create new token", and use an account that belongs to the work. The token may do everything that this account may, so give the account only the projects that it needs. An administrator of the company can switch off such tokens.
- **The own account of each person**, or one account to which an administrator agrees: make an app in the same console, enter `https://<address of the Runtime>/connect/callback` under "OAuth" as a redirect URL, choose the permissions of the table, and give the connection its `client_id` and its secret. Then agents see and do only what the person may.

`workspace` is the first long number in the address of every page of Asana.

`projects` keeps a connection to some projects: their numbers with a comma between them, and `own` for those that belong to the account, also the ones that it makes later. Every action holds to them: a task cannot be moved out of them or into them, a comment or a file is looked up by its task, and a task below another one by the one above it. What belongs to the whole company (tags, fields and goals) can then be read and not changed. Without this setting the connection works in all that the account sees.

| What the package does | The right |
| --- | --- |
| Finds and reads tasks | `tasks:read`, `projects:read`, `custom_fields:read`, `users:read`, `workspaces.typeahead:read` |
| Makes and changes tasks, moves them, gives tags | `tasks:write` |
| Reads, writes and deletes comments | `stories:read`, `stories:write`, `stories:delete` |
| Reads, adds and removes files | `attachments:read`, `attachments:write`, `attachments:delete` |
| Deletes tasks | `tasks:delete` |
| Makes, copies, changes and archives projects and their sections | `projects:write`, `jobs:read`, `project_templates:read`, `teams:read`, `workspaces:read` |
| Reads who is in a team, reads portfolios and goals | `team_memberships:read`, `portfolios:read`, `goals:read` |
| Puts projects into portfolios | `portfolios:write` |
| Makes fields and their choices, makes tags | `custom_fields:write`, `tags:read`, `tags:write` |
| Writes and reads how a project stands, its brief and its people, changes a goal, reads periods, plans who works how much, deletes a tag or a field | `default`, "Full permissions" |

The form of the connection shows the rights that the chosen actions need, and no others. For the last line of the table Asana has [no smaller right yet](https://developers.asana.com/docs/oauth-scopes): only "Full permissions" opens it, and an app that asks for it can ask for nothing beside it. So the form asks for `default` alone as soon as one of these actions is chosen. With a personal access token there is no such choice.

### What to know

- **Projects, sections, tags and people** are named as they stand in Asana, or by their number. Projects and tasks can also be given as the address of their page. A name that is not there, or that two have, is refused before anything leaves, and the step says what there is.
- **A new task needs a place**: a project, a task above it, or somebody who has it. Otherwise nobody would find it again.
- **Texts** keep headings, lists, tables, code, quotations, links and mentions both ways. Asana has headings of two sizes, so a smaller one becomes the second. A comment has no headings and no tables there: they come as bold lines and as lists.
- **Mentions** are `[Mia](mention:<name>)`, with a name or a mail address. Whoever is mentioned follows the task from then on, because Asana tells only those who follow.
- **`addText`** puts words below the text and leaves everything else as it is. A new `text` that would lose a picture or something else that Markdown cannot hold is refused, unless `mayLose` says that this is right.
- **Own fields** are given by their names under `more`. "Read a project" says which ones it has and what can be chosen. Two fields with one name and one type are one for a package. A field that a formula fills is only read.
- **The plan.** Own fields and the search need a paid plan of Asana. On a free one, tasks are found by project, section or person, also with `words`.
- **The search** knows something new after about a minute. Tasks of a project, a section or a person are right at once.
- **Somebody else was faster.** Asana has no versions. A change is refused when the task was changed, or somebody commented, since the step has read it.
- **Lost answers.** A task carries no number of the attempt in Asana. Before a new task or comment, the Runtime writes down which ones with the same words the account has made already. When the answer gets lost, a further one with the same words, made since then, is the one.
- **Out of its last project**, a task is seen only by those who follow it or have it. The step says so.
- **A deleted task** can be taken back in Asana for 30 days, by the person who has deleted it, and not by a package.
- **Starts** ask every five minutes, in one project, or for all tasks that the account has: a new task, a changed one, one that went into another section, a new comment. Two more look at all projects or at one: a project got a new state, somebody made a project. What the account itself did starts nothing, unless `alsoOwn` says so.

### Projects

- **From a template.** "Read a template of projects" says which dates and roles it asks for. The beginning goes into `start`, the end into `due`, every other date into `dates` by its name. A date that is missing is said before anything is made.
- **Dates and public holidays.** Asana counts the dates of the tasks from the beginning, and knows weekends but no holidays. With `freeDays` every task that would lie on one of these days goes on to the next day of work, also the tasks below another one. `alsoWeekends` says that people work on Saturdays and Sundays. The answer says how many were moved. A task with a time keeps it by the clock of `zone`, such as `Europe/Berlin`, also when the clocks change in between. Without `zone` that is UTC.
- **A copy** takes with it what `takes` names. As long as you say nothing: the texts, who has a task, the dates, the tasks below and the tags, and nobody of the people, so nobody is told. `start` or `due` moves every date by the same number of days.
- **By its name or its number.** A project, a template, a tag or a field can have a name of digits, such as 2027. Digits alone are its number from five on.
- **Making and copying takes Asana up to a minute.** The run waits, and asks how far it is. It goes on as soon as the copy is there. When the answer with the number of the work is lost, a new project with this name shows that Asana has heard it. A part of a project that Asana could not finish is told, and stays for somebody to look at.
- **An archived project** is opened again with one press on the page of the run.
- **Two sections with one name**: the step says so, with the number of each.
- **"Move tasks to a section"** takes the named tasks or all of one section, a hundred with one call, in their order. The answer says whether others are left.
- **How a project stands** is told by Asana to everybody who follows the project.
- **People.** Bringing somebody in, taking somebody out, and making a project private or open wait for a person, who sees what each one may do before and after. An owner cannot be taken out. "Read who is in a project" lists everybody with what they may do.
- **What is deleted** waits for a person too, who sees its name and where it is: a section, a written state, a field, a tag, a place in the plan of a project.

### What needs which plan

The step says it in the words of Asana, with the name of the plan. Asana has changed what is in which plan before, so [its page](https://asana.com/pricing) counts.

| What | The smallest plan (read on 2026-12-31) |
| --- | --- |
| Templates of projects, own fields, the beginning and the end of a project, the search | Starter |
| Portfolios, goals, periods | Advanced |
| Who works how much ("allocations") | Enterprise |

A portfolio that somebody else owns is found by its name only: Asana lists only those that the account owns.

### What has no way back, and why

Every other action that changes something can be taken back from the page of the run.

| Action | Why not |
| --- | --- |
| Change a project, Rename or move a section, Change a goal, Change who works how much, Change a choice of a field | The answer holds what stood there `before`. The same action writes it again, but meanwhile somebody may have changed it, so a person decides |
| Change a task | It changes many things at once, and what stood there is in the history of the task in Asana. A step that has read the task before can write it again |
| Put a task into a project or section, Move many tasks to a section, Put a task below another one | The answer says where they were. The same action brings them back |
| Delete a task, Delete a comment, Remove a file from a task, Delete a written state, Take somebody out of the plan of a project, Delete a tag, Delete a field | Asana gives none of them back to a program |

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The token was taken away, or the person has left | Make a new one and enter it on the page of the connection |
| There is no project "…" here | It has another name, is archived, or is private and the account is no member | Look at "Find projects", or take the account into the project |
| The project has no section "…" | The sections have other names | Take one of those that the step names |
| Finding tasks by words alone needs a paid plan | The workspace has a free plan | Name a project, a section or a person |
| … need another plan of Asana | The workspace does not pay for it. The answer of Asana with the name of the plan stands behind it | Another plan, or leave the step out |
| This connection works only in the projects that its setting "projects" names | The setting `projects` keeps it out | An administrator adds the project, or `own` |
| In an organisation every project belongs to a team | No team was named | Name one. "List the teams" shows them |
| Somebody has changed this task since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |
| It takes no more calls for now | 1,500 calls in a minute, 150 on a free plan, 60 of the search | Nothing. The Runtime waits as long as Asana says |

## Trello

### Two ways to sign in

```yaml
boards:
  kind: app
  settings:
    app: trello
    sign_in: key
    fields: { api_key: 00000000000000000000000000ade0e7 }
    actions: [find-cards, read-card, make-card, move-card, write-comment]
    only: { make-card: { board: [Website] } }              # agents make cards on this board and on no other one
  secret: { env: TRELLO_TOKEN }
```

- **An API key and a token** are the quickest way. Open [the page of your Trello apps](https://trello.com/power-ups/admin), make an app, and choose "API key". The key names the app, is no secret and goes into `api_key`. The link "Token" beside it makes a token of the account with which you are signed in there: that one is the secret. It may do everything that this account may, so take an account that belongs to the work, and put it on the boards that agents need.
- **The own account of each person**, or one account to which an administrator agrees: in the same app, switch on OAuth 2.0, enter `https://<address of the Runtime>/connect/callback` as a callback URL, choose the scopes of the table, and give the connection its `client_id` and its secret. `api_key` stays empty then. Agents see and do only what the person may.

`boards` keeps a connection to some boards: the eight signs behind `/b/` in their addresses with a comma between them, and `own` for those that the account has made, also the ones that it makes later. Every action holds to them: a card is looked up before anything happens to it, and neither a card nor a whole list can be moved or copied to a board that is not among them. Without this setting the connection works on every board that the account sees.

| What the package does | The right |
| --- | --- |
| Finds and reads boards, cards, comments, files, votes and the history of a board | `read:board:trello` |
| Makes, changes, moves and deletes cards and everything on them, makes, copies, changes and closes boards, with their lists, labels and own fields | `write:board:trello` |
| Leaves out what the account did itself, and finds it again | `read:member:trello` |
| Lists workspaces and who is in them, says in which one a new board goes | `read:organization:trello` |
| Brings people onto a board, takes them off, says what they may do | `write:board:membership:trello` |

### What to know

- **Boards, lists, labels and people** are named as they stand in Trello, or by their number. Boards and cards can also be given as the address of their page. A label without a name is called by its color. A name that is not there, or that two have, is refused before anything leaves, and the step says what there is.
- **People** are found by the name of their account or their own name, and for a card only when they are on the board. Trello shows no mail addresses to a program.
- **Texts** are Markdown in Trello too, and stay as they were written when they keep its rules, up to 16,384 characters. Trello shows no tables: their lines stay there as text.
- **Mentions** are `[Mia](mention:<name of the account>)`. In Trello that is `@` and the name, and so it comes back when somebody reads it. `mention:card` tells everybody on the card, and `mention:board` everybody on the board.
- **Moving a card** can take it to another board. Labels and own fields belong to a board, so the card loses them there, and the step says so. The answer names the board and the list where the card was before.
- **Own fields** have an action of their own, "Fill in fields of your own", because Trello takes them in a request of their own. Each board has other ones. Two fields with one name and one type are one for a package. An administrator of the board switches own fields on.
- **Finding cards** needs a board, some words, or `me` as the person. Words are looked for in titles, texts, comments and checklists, and something new is found after a while. The cards of a board or a list are right at once.
- **Somebody else was faster.** Trello has no versions. A change is refused when anybody has touched the card, or commented on it, since the step has read it.
- **Lost answers.** A card carries no number of the attempt in Trello. Before a new card, comment, checklist or file, the Runtime writes down which ones the account has made there already. When the answer gets lost, a further one with the same words, made since then, is the one.
- **A deleted card** is gone for good, with everything on it. `isArchived: true` puts it away, and `false` brings it back.
- **Starts** ask one board every five minutes: a new card, a changed one, one in another list, a new comment, an item of a checklist that somebody has ticked. One more looks every quarter of an hour whether the account is on a new board. Trello does not tell of changed labels and own fields. It signs its own events with SHA-1, which is too weak to begin work with, so the Runtime does not take them.
- **Limits.** Trello takes 100 calls in 10 seconds of one token. It is much stricter with its search, so name a board where you can.

### Boards

- **A new board** has the lists that you name, from left to right, and no labels. Only the account sees it until people come onto it. `seenBy: workspace` shows it to everybody in the workspace. `seenBy: everybody` shows it to the whole internet, so a person says yes first.
- **The workspace.** An account that is in more than one names it. "List the workspaces" shows them with their plans.
- **A copy** has the lists, the labels, the own fields and the cards of the other board, with their checklists and files. Nobody of its people comes along, and no comment. `withCards: false` leaves the cards out. A template of your own is a board that is copied like this.
- **An archived list** keeps its cards, and nobody sees them on the board any more. The person who says yes sees which ones they are. Before a board is closed, they see its lists, how many cards are open and how many people work with it. The list and a closed board are opened again with one press on the page of the run.
- **Two lists or labels with one name**: the step says so, with the number of each list, or the color of each label.
- **"Move all cards of a list"** takes one call, whether it is one card or a thousand. Archived cards stay where they are.
- **An item becomes a card** in two steps: a card with the words, the time and the person of the item, and then the item goes. When something breaks in between, the next try goes on with the second step.
- **People** come onto a board by their name when they are in its workspace. Somebody from outside has to be named with `@` and the exact name of the account, because Trello has many people with the same name. A person says yes first, and sees what each one may do before and after. Trello invites nobody by mail through this package: that would tell an address to Trello that it does not know.
- **Votes** are those of the account itself. Trello lets nobody vote for others, and a new board allows no votes until somebody says who may.
- **The history** says who did what. Trello tells a program nothing there about labels, own fields and deleted comments, and a deleted card takes its history with it.
- **Stickers** are left out on purpose: they are pictures without a meaning that a program could read.

### What needs which plan

Trello says no without the name of the plan, so the step adds it. [The page of Trello](https://trello.com/pricing) counts.

| What | The smallest plan (read on 2026-12-31) |
| --- | --- |
| More than 10 open boards in a workspace | Standard |
| Own fields and their choices | Standard |
| People who may only read a board ("observers") | Premium |

### What has no way back, and why

Every other action that changes something can be taken back from the page of the run.

| Action | Why not |
| --- | --- |
| Change a board, Rename or move a list, Change a label | The answer holds what stood there before. The same action writes it again, but meanwhile somebody may have changed it, so a person decides |
| Change a card, Fill in fields of your own, Tick or change an item of a checklist | They change many things at once, and what stood there is in the history of the card in Trello. A step that has read the card before can write it again |
| Move a card | The answer says on which board and in which list it was. The same action brings it back, without what the other board did not have |
| Move all cards of a list | The answer says in which list they were. Cards that were in the other list already would come along on the way back |
| Turn an item into a card | The card is deleted with "Delete a card", and "Add an item to a checklist" writes the item again |
| Delete a card, Delete a comment, Remove a checklist, Remove an item from a checklist, Remove a file or link from a card | Trello gives none of them back |
| Delete a label, Delete a field of your own, Remove a choice of a field | They go from every card of the board, and Trello gives none of them back. A person says yes first |

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| "invalid key" or "invalid token" | The key is not the one of the app, or the token was taken away | Make a new token and enter it on the page of the connection |
| "unauthorized … permission requested" | The account is not on the board, or only watches it | Put the account on the board as a member |
| There is no board "…" | It has another name, is closed, or the account is not on it | Look at "Find boards", or put the account on the board |
| "board is closed" | Somebody has closed the board | Open it again in Trello, or name another one |
| "Power-Up disabled" | Own fields are switched off on this board | An administrator of the board switches them on |
| The workspace … has as many open boards as its plan allows | A free workspace holds 10 open boards | Close one, or take another plan |
| Trello lets nobody make own fields on the board "…" | The workspace has no paid plan, or they are switched off on this board | Another plan, or an administrator of the board switches them on |
| "Unauthorized for read-only workspace" | Trello has locked the workspace, because it holds more than its plan allows | Somebody looks at the workspace in Trello |
| "Board has too many open lists" | The board is full | Archive lists that nobody needs |
| This connection works only on the boards that its setting "boards" names | The setting `boards` keeps it out | An administrator adds the board, or `own` |
| This account may not vote for a card of this board | Nobody may vote there, or only others | "Change a board" with `votedBy`, by somebody who leads the board |
| Somebody has changed this card since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |

## One project for each order

The ready project **Set up a project** in the [app store](app-store.md) makes for each order a project in Asana or a board in Trello. Somebody types the order in the words of the customer, the first day, the days on which nobody works, and who gets in. After some seconds the project is there, with a page as a Word document that names every piece of work with its day and its link.

- **In Asana** it begins with one of your templates: its sections, its own fields, its people, and all its days moved to the new beginning. In Trello it is a board with the lists Find out, Agree, Prepare, Do and Hand over, and three labels.
- **What only this order needs** is found by an agent, at most 20 pieces of work. It has no tools and names no date: it says on which day of work something has to be done, and code counts the days around weekends and public holidays.
- **What a stranger writes into an order** changes nothing. A rule leaves out what holds a link, a mail address or an account, what names a part that the project does not have, and what is there already. The page says what was left out, and why.

What it does by itself, and what a person decides:

| When | What happens |
| --- | --- |
| No template has the name, or several have | Somebody of the project team is asked which one is meant |
| The template needs a day that the order does not have, or the order names a day or a role that the template does not know | Nothing is made. The end of the run says what is missing |
| Somebody gets in | The project lead sees who it is and what they may do before and after. Without the yes the project is there and nobody new is in it |
| The same order comes once more | The project that is there gets what is missing. No second one is made |
| The same order comes with another name, other days or another workspace | Nothing is made and nothing is changed. The run says that this was done before with another input. Change the project itself, or put it away and use a new number for the order |
| Somebody has taken the project back, and the order comes once more | A person says whether a new one is made |
| The account of Trello is in more than one workspace, and the order names none | Nothing is made. The run says which ones there are, and the order has a field for it |
| Work is still open when a project is put away | The project lead sees what it is and decides. Closing a board always waits for a yes |

A project that was put away is opened again with one press on the page of the run. A template with 40 tasks and five pieces of work beside it take 59 requests and about six seconds in our copy of Asana.

To take it into use:

1. Switch on `connections`, `files` and `flows` for the area. Connect the systems with the names `asana` and `trello`, or change the names in `connections.yaml`. Whoever works with only one of them takes the other one out in Studio.
2. Press "Use it" in the app store, and put the roles of your company in the place of `role:project-team`, `role:project-lead` and `role:project-office`, also in `policies/projects.cedar`.
3. Write in `documents/how-we-set-up-projects.md` what holds in your company, and name your own lists and labels in `workflows/set-up.yaml`.

## ClickUp

### Two ways to sign in

```yaml
tasks:
  kind: app
  settings:
    app: clickup
    sign_in: key
    fields: { workspace: "9012345678" }
    actions: [find-tasks, read-task, make-task, change-task, move-task, write-comment]
    only: { make-task: { list: [Website / Shop] } }        # agents make tasks in this list and in no other one
  secret: { env: CLICKUP_TOKEN }
```

- **A personal API token** is the quickest way. In ClickUp, open "Settings", then [Apps](https://app.clickup.com/settings/apps), and make one. It begins with `pk_`, has no end, and may do everything that this account may, so take an account that belongs to the work, and give it only the spaces that agents need.
- **The own account of each person**, or one account to which an administrator agrees: an owner or an administrator of the workspace opens the same page, makes an app and enters `https://<address of the Runtime>/connect/callback` as its redirect URL. The connection gets the `client_id` and the secret. ClickUp knows no single rights: an app may do what the person may who has let it in.

`workspace` is the first number in the address of every page: `app.clickup.com/9012345678/…`. An account can be in several workspaces, and one token reaches them all. The connection stays in this one: a task, a list or a comment of another workspace is refused, also when somebody gives its number or its address.

### What to know

- **Lists, states, tags and people** are named as they stand in ClickUp. Where two lists have one name, the space or the folder stands before it: `Website / Shop`. Lists and tasks can also be given by their number or as the address of their page, and tasks by the number that people see, such as `DEV-12`. A name that is not there, or that two have, is refused before anything leaves, and the step says what there is. ClickUp itself would make a new tag of a wrong one.
- **Finding tasks** goes by list, state, person, tag and time. The interface of ClickUp has no search for words, so `words` is looked for in the titles and texts of the newest 2,000 tasks that fit the rest, and the step says when there were more. Name a list or a time in a large workspace.
- **Texts** of a task are Markdown in ClickUp too, and stay as they were written when they keep its rules. A comment has a form of its own there: a heading becomes a bold line, a table its lines as text, and everything else comes back as it was.
- **Mentions** are `[Mia](mention:<mail address>)`. In a comment they name the person, who hears of it. In the text of a task ClickUp takes no mentions from a program: the name stands there as `@Mia`, nobody hears of it, and the step says so. Give the task to the person, or write a comment.
- **Moving a task to another list** can need another state, because each list can have its own. When the new list does not have the state, the step says which ones there are, and `state` names one. Own fields that the new list does not have lose their value, and the step names them. The answer holds the list and the state from before, so that the way back is known. A subtask stays in the list of its task.
- **Own fields** have an action of their own, "Fill in one of your own fields", because ClickUp takes each one in a request of its own. It takes one field at a time, so that a lost answer never leaves half of them. A new task takes all of them at once. Fields of people and of other tasks are read and not written. The Runtime looks for the fields in the 30 largest lists of the workspace.
- **Somebody else was faster.** ClickUp has no versions. A change is refused when anybody has touched the task, or commented on it, since the step has read it.
- **Lost answers.** A task carries no number of the attempt in ClickUp. Before a new task or comment, the Runtime writes down which ones the account has made already. When the answer gets lost, a further one with the same words, made since then, is the one.
- **A deleted task** goes to the trash of ClickUp for 30 days, with its subtasks. `isArchived: true` puts it away, and `false` brings it back.
- **Starts** ask every five minutes: a new task, a changed one, one in another state, a new comment. A changed task starts again whenever the workflow itself changes it, because ClickUp does not say who it was: let the workflow end when there is nothing to do. After 20 runs [in a row](starts.md#runs-in-a-row), the next one waits for a person. "A task has another state" needs the ClickApp "Total time in Status", which an administrator switches on.
- **When ClickUp should tell at once**, it takes one request, because no page of ClickUp makes such a webhook. Whoever has the token of the connection sends it once, with the address that the Console shows. The answer holds a `secret`: enter it as `events`.

  ```sh
  curl -X POST "https://api.clickup.com/api/v2/team/9012345678/webhook" \
    -H "Authorization: $CLICKUP_TOKEN" -H "Content-Type: application/json" \
    -d '{"endpoint":"https://agents.example.com/api/v1/connection-events/support.tasks","events":["taskCreated","taskUpdated","taskStatusUpdated","taskCommentPosted"]}'
  ```

- **Limits.** ClickUp takes 100 calls a minute of one token in most plans, and more in the larger ones. A name costs calls, because the lists have to be read first: a large workspace is quicker with numbers.

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| "Token invalid" | The token was made anew or taken away | Make a new token and enter it on the page of the connection |
| "Team not authorized" | The account does not see this task or list, or it does not exist. ClickUp does not say which | Put the account into the space, or look at the number |
| "You do not have access to do this" | The account may only read there, or the comment is of somebody else | Give the account the right to change |
| … is in another workspace than the one of the connection | The number or the address belongs to another workspace | Make a connection for that one |
| There is no list "…" | It has another name, or the account does not see it | Look at "Find lists", or put the account into the space |
| "Time in Status ClickApp is not enabled" | ClickUp does not keep since when a task has its state | An administrator switches on the ClickApp "Total time in Status" |
| Somebody has changed this task since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |

## Notion

### Two ways to sign in

```yaml
wiki:
  kind: app
  settings:
    app: notion
    sign_in: key
    actions: [find-pages, read-page, find-rows, read-row, make-row, change-row, write-comment]
    only: { make-row: { database: [16db09a8-0f45-4f51-af30-5a6561f0dd92] } }   # agents make rows in this database and in no other one
  secret: { env: NOTION_TOKEN }
```

- **An internal connection** is the best way for work that no single person does. An owner of the workspace opens [My connections](https://app.notion.com/developers/connections), makes one with the access that agents need (read, update and insert content, read and insert comments, and read user information with email addresses), and copies its secret. It begins with `ntn_`. It sees nothing at first: on each page or database that agents need, somebody opens the menu "•••", "Connections", and adds it. Everything below that page comes with it.
- **The own account of each person**, or one account to which an administrator agrees: the owner of the workspace makes a public connection on the same page and enters `https://<address of the Runtime>/connect/callback` as its redirect URI. The connection gets the `client_id` and the secret. When a person agrees, Notion asks which pages they share, and only those are there. What it may do stands in the settings of the connection at Notion, so the page asks for no single rights.

A personal access token of one person works as `key` too. It may do what the person may, but it cannot read who else is in the workspace.

### What to know

- **Pages, databases and rows.** A row of a database is a page: whatever a package can do with a page, such as writing a comment or adding a file, it can do with a row. "Find rows", "Read a row", "Make a row" and "Change a row" know the fields of the database beside that. Every one of them takes a number or the address of the page. A database can have more than one table; then the step names the tables with their numbers.
- **Finding pages** looks in titles only, as the interface of Notion does, and a new page is found some seconds later. "Find rows" takes conditions on every field, such as `{ field: Status, is: same, value: Done }`, and is exact at once.
- **Texts** come as Markdown. Files, embedded pages, dates, colours, boxes and columns stand in it as parts that a package leaves where they are. A change of the whole text that would lose one is refused, and so is one that leaves out a page below, because Notion puts that page into the trash. `mayLose: true` allows it.
- **Mentions** are `[Mia](mention:<mail address>)`, and `me` is the account of the connection. Without the right to read user information, or with a personal token, only the numbers of people work, as they stand in the fields of a row.
- **Choices and states** have to be there already. Notion itself would make a new choice of a wrong word, for everybody. A state is never empty.
- **People, relations and dates** in the field `more` are texts: `mia@example.com, adam@example.com`, the numbers or addresses of the rows, and `2027-05-01` or `2027-05-01T08:00:00Z/2027-05-01T10:00:00Z`. Formulas, numbers that Notion counts, and files are read and not written. `add-file` puts a file into the text of the page.
- **Moving a page into a database** keeps the values of the fields that have the same name and kind there. The step says which values are gone.
- **Somebody else was faster.** Notion has no versions, and tells the time of a change only to the minute. So the Runtime compares the page itself, its text and its fields, right before it changes something.
- **Lost answers.** A page or a comment carries no number of the attempt. Before a new one, the Runtime writes down which ones the account has made already with this title or these words. When the answer gets lost, a further one is the one.
- **Files** go there up to 20 MB, and come from there up to [as much as the area takes](files.md#how-large-files-can-be): 50 MB as it comes, and up to 100 MB.
- **Starts** ask every five minutes: a new row, a changed row, a new comment on a page. `field` and `value` hold a start to the rows with a state, such as `Status` and `Done`. Changes within one minute are told once, when the minute is over. Comments on single words of a text are not told.
- **Limits.** Notion takes 180 calls a minute of one connection, and three questions a second to one database. The connection waits by itself.

### Databases, their columns, and single blocks

A project or an agent can also make a database, change its columns, copy a page or a template, and work with one block of a text. These actions stand beside those for pages and rows, each with a switch of its own on the page of the connection.

- **A new database** gets its columns at once, each with a kind: `text`, `number`, `choice`, `choices`, `status`, `checkbox`, `day`, `people`, `relation`, `link`, `mail`, `phone`, `files`, `place`, `formula`, `sum`, and those that Notion fills, such as `made_at`. The column of the titles is there in any case, and `titleField` names it. A relation says with `to` to which database it goes, and a sum goes `through` a relation to a `field` over there.
- **A column that becomes another kind** keeps what the new kind can hold. The Runtime reads every value first and writes back those that Notion itself would lose. When some row has something that the new kind cannot hold, nothing is changed, and the step says in how many rows and in which one. `mayLose: true` allows it, and the result counts them (`lost`). This works for up to 1,000 rows with a value.
- **What Notion does not allow**, the step says before it asks: the title stays the title and cannot be deleted, a place never becomes something else, and a column over which others calculate goes only after them.
- **A choice that rows still have** is taken away only with `mayLose`.
- **A copy of a page** is made by Notion, with everything on it. `make-row-from-template` fills a new row from a template of its database. Notion needs a moment for both, and the step waits until the text is there.
- **Blocks** are the paragraphs, headings and lines of a page, each with a number. `read-blocks` gives them with the kind and the text, down to four levels. `add-blocks` puts new ones behind another one (`after`), at the start or at the end. A block changes its words and whether it is done, and never its kind. A deleted one lies in the trash, and `restore-block` takes it out.
- **An answer to a comment** stands in the same thread. Notion shows a connection no comment that is settled.

These limits are checked before the call, so that nothing is done by halves ([the document of Notion](https://developers.notion.com/reference/request-limits)):

| | Limit |
| --- | --- |
| A piece of text | 2,000 characters. A longer one is sent in pieces that stand together |
| Blocks in one call | 100, in at most two levels below each other. `change-text` with `addText` takes more |
| Choices of a column | 1,000, each with 1 to 100 characters and without a comma |
| Rows whose values are looked at before a column changes | 1,000 |
| A file | 20 MB |

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| "API token is invalid" | The secret was made anew or taken away | Copy the new one and enter it on the page of the connection |
| "Could not find page with ID …" | The page is not shared with the connection, or it does not exist. Notion does not say which | On the page, "•••", "Connections", add it |
| "Insufficient permissions for this endpoint" | The connection may not do this in Notion | On the page of the connection at Notion, tick the capability |
| This account may not see who is in Notion | The right to read user information is missing, or the key is a personal token | Tick it, or name people by their numbers |
| The text that is there has something that would be gone | A change of the whole text would lose a picture, a page below, or a comment on words | Leave the parts where they are, use "add text", or allow it with `mayLose` |
| Somebody has changed this page since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |
