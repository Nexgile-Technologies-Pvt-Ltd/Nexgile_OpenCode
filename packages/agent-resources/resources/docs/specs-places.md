# Where everything is in Specs

This page is for Nexgile Specs. It lists every page of a project, every tab of its settings and the pages around it:
what you find there, who has it, and the end of its address. Use it when you ask "Where do I …?".

**Screens on this page:** the menu of a project, **All tools**, a project's **Settings**, the bar and the four tabs of
a document, your **Account** and the organisation's settings.

## The menu of a project

The menu stands at the left of every page of a project. On a phone it is behind the button with the project's name, at
the top of the page. The name at the top of the menu leads to another project.

A project's address is `/o/<organisation>/specs/<KEY>`. The last column of the tables says what follows it.

| Group | Place | What you do there | Address |
|---|---|---|---|
| | **Home** | See how far the project is (five numbers), what waits for you (**Waits for you**), and what the agents do now (**Agents at work**) | |
| **Plan** | **Requirements** | Read and begin specs. Its tabs are **Specs**, **Features** and **Product** | `/requirements` |
| | **Designs** | See the parts of the system on a map, and the design documents | `/design` |
| **Build** | **Work** | Plan and follow the work items: by phase, as a table, a board or a roadmap | `/items` |
| | **Tests** | Write test cases, run them, follow bugs. Its tabs are **Test cases**, **Test runs**, **Bugs**, **Rules**, **AI test sets** and **Test data** | `/tests` |
| **Learn** | **Feedback** | Read what people say, sort it into themes, connect your application | `/feedback` |
| | **Knowledge** | Keep the files, notes and recordings of the project, for people and for the agent | `/knowledge` |
| **Agents** | **Automations** | See, set up and switch off what runs by itself, such as the comparison of code and documents after each push | `/automations` |
| | **Skills** | See, change and make the instructions that the agent follows for one kind of work | `/skills` |

Below the line stand **All tools**, **Settings** and, until the first change is built, **Get started** with six steps.
Whoever joins later finds **Where to begin** on **Home** instead, and the six steps under **Help**.
You see only the places that you may use and that your organisation has not switched off. In a programme, which holds
several projects together, **Projects** is in the menu too.

Two kinds of people have fewer pages, and neither the settings nor **All tools**:

- **Who works on a part of the project:** **Home**, **Requirements**, **Features**, **Designs** (the map of the system),
  **Work**, **Tests**, **Knowledge** and **All conversations**.
- **A guest with a role in the project:** the same, and also **Product** and **Open points**. The code is for members.

The keys `G` and then `H`, `R`, `D`, `W`, `T`, `F`, `K`, `A` or `S` open these places. `?` shows all keys.

## All tools

**All tools** in the menu lists what you need now and then. The pin beside a tool puts it into your menu, up to three.
The tool you opened last stays in the menu too, until you open another one.

| Group | Tool | What it is for | Address |
|---|---|---|---|
| **Quality and proof** | **Code and documents** | Places where the code and a document say different things | `/differences` |
| | **Security findings** | What was found in the code, the most serious first. For the security contacts | `/security` |
| | **Open points** | Questions that nobody answered yet, assumptions, and odd things in the code | `/open-points` |
| | **Sources to check** | Files that changed since a requirement used them | `/sources-to-check` |
| | **Question sets** | Ask several people the same questions, with a last day. For Editors and above | `/question-sets` |
| | **Topics** | What a product of this kind needs an answer to, and what is missing | `/topics` |
| | **Why the rules are as they are** | Which ticket or change request asked for each rule | `/requirements/reasons` |
| | **Rules to check** | Say of one rule at a time whether it is right in your work. For whoever may comment | `/checks` |
| | **Progress of the checks** | How far the people are whom you asked to check rules. For Editors and above | `/checks/progress` |
| | **What changed?** | Does the code still do what the rules of each feature say? | `/what-changed` |
| **Planning** | **Write down what the product does** | Let the agents read the code and the documents and write the whole product down. For Editors and above | `/recovery` |
| | **Results** | How long the work takes, what comes back, and what the agents cost for each finished item | `/results` |
| | **Actions in other systems** | What has to happen in other systems, such as Jira. Nothing is written there before a person says yes to exactly these words | `/actions` |
| | **Releases** | What is in each version, frozen as it was, and the comparison of two of them | `/releases` |
| | **Demand lists** | What a customer or a contract asks for, line by line | `/demands` |
| | **Scope** | How important each requirement is, what it takes, and what fits before a date | `/scope` |
| | **Change requests** | Wishes that came after a version was frozen, and how they were decided | `/changes` |
| **Old systems** | **What the old system does** | Let an agent read old code and write down what it does | `/old-system` |
| | **Old and new compared** | Does the new system do everything that the old one did? | `/parity` |
| | **Plan the switch-over** | Who does what in the hours when the new system takes over | `/switch-over` |
| | **What was measured** | How long the old system takes, and how much it works through | `/measurements` |
| | **Programs without source** | Describe from its screens what an old program does | `/lost-programs` |
| | **SAP and Salesforce** | What you have there, and what an upgrade does to it | `/upgrades` |
| **More than one product** | **Shared requirements** | Requirements that other projects use as their own | `/shared-requirements` |
| | **Where features are live** | In which countries, for which customers and at which sites | `/places` |
| | **Forks** | What the copies of the product for one customer do differently | `/forks` |
| | **Bring products together** | Choose for each thing which product's way stays | `/merge` |
| | **Compare with another system** | Find the same thing in two systems, and where their rules differ | `/o/<organisation>/specs/compare?projects=<KEY>` |
| **History** | **What happened** | Everything that was done in the project, by person and day, and the versions of all documents | `/history` |
| | **All conversations** | Your own chats with the agent in this project | `/ask` |

## The settings of a project

**Settings** at the end of the menu. Everybody of the project may open it and reads there what they may not change.
Owners and Admins of the project change it. A tab with "Owners and Admins" is shown to them alone.

| Group | Tab | What you set there | Address |
|---|---|---|---|
| **Basics** | **General** | Name, key, description, who can see the project; **Archive project**. Owners and Admins | `/settings/general` |
| | **Statuses** | The names and the order of the statuses of work items | `/settings/statuses` |
| | **Programmes** | The programmes that the project is in. Owners and Admins | `/settings/programmes` |
| | **Requests from projects** | Whether other projects may ask this one for something | `/settings/requests` |
| **People and approval** | **Members** | Who is in the project, with which role; add a colleague, change a role | `/settings/members` |
| | **Access to parts** | People who work on some features only. Owners and Admins | `/settings/parts` |
| | **Guests** | People from outside who can open documents. Owners and Admins | `/settings/guests` |
| | **Approvals** | Who has to approve the specs that are made from now on | `/settings/approvals` |
| | **Urgent fixes** | Until when a spec is owed after a fix that went live first | `/settings/urgent-fixes` |
| | **Security contacts** | Who is told about security findings | `/settings/security-contacts` |
| **Documents** | **Templates** | What new documents start with, and the writing standard for requirements | `/settings/templates` |
| | **Terms** | The glossary: the words of the project, what they mean, and which word to use | `/settings/terms` |
| | **Variants** | The countries, customers or editions that the text is written for | `/settings/variants` |
| | **Design categories** | The categories of design documents. Owners and Admins | `/settings/design-categories` |
| | **Standards** | Which of the organisation's rules for designs hold here, and exceptions | `/settings/standards` |
| **Code** | **Repositories** | The repositories of the project; connect one from GitHub, GitLab or another Git server | `/settings/repositories` |
| | **Pull requests** | How pull requests move work items. Owners and Admins | `/settings/pull-requests` |
| | **Drift checks** | The checks of a pull request against the documents | `/settings/drift-checks` |
| | **Test accounts** | The accounts with which the agent signs in to your test environment. Owners and Admins | `/settings/test-accounts` |
| **Other systems** | **Tickets** | Tickets of Jira, Azure DevOps, GitHub or GitLab that are copied here | `/settings/tickets` |
| | **Publishing** | Where approved specs can be read outside Nexgile: Confluence or SharePoint | `/settings/publishing` |
| | **Figma** | The Figma files whose frames the documents may show | `/settings/figma` |
| | **Feedback form** | Leads to **Connect** under **Feedback**. Editors and above | `/settings/feedback-form` |

## In a document

Every document (a spec, a feature, a design, a product document, a skill, a page of Knowledge) has the same places:

| Where | What is there |
|---|---|
| The bar over the text | The name, the state, who else has it open, **Connection map**, **Share** (Owners and Admins of the project), and the three dots, **More actions** |
| The line below it | The steps of a spec: **Requirements**, **Design**, **Tasks** and **Build**, with a tick at what is approved |
| **More actions** | Everything else, in groups: **Work on it** (approve, ask for a review, send back, reopen; **Editing**, **Suggesting**, **Viewing**; **Name this version**; **Approval settings**), **Add to the text**, **Agent**, **See** (**History**, **Compare with the last version**, **Outline**, **Impact**, **Scope**), **Take it with you** (Word, PDF, Markdown, **Copy link**, **Copy link to this place**), **Place** (**Rename**, folder), and deleting at the end |
| Selected words | A small bar: **Comment**, **Ask agent**, bold, a link, and **More** |
| `/` in the text | What can be added at this place |

Beside the text stand four tabs:

| Tab | What is in it |
|---|---|
| **Agent** | Your chats with the agent, and what it does for this document |
| **Comments** | The comments and the suggestions that wait, then **Checks** and **Analyze** |
| **Connections** | What the document rests on and leads to: sources, code, features, tests, work items, links |
| **History** | The steps of the spec, who approved what and when, and the versions of the document |

## Around the projects

| Page | What is there | Address |
|---|---|---|
| **Specs** | All projects that you can see (the first ten, those where something happened last; **Find a project** and **Show all** for the others), **New project**, **Shared with me** (single documents that somebody gave you), **Archived** projects, and the pages that go over all projects | `/o/<organisation>/specs` |
| **My work** | The work items that are assigned to you, in every project | `/o/<organisation>/specs/my-work` |
| **Search** | Words in documents, comments, work items, test cases and open points; everything else of a project by its name or key, such as a file of Knowledge, feedback, a release or a change request. `Ctrl+Shift+F` (Cmd+Shift+F on a Mac) from anywhere in Specs | `/o/<organisation>/specs/search` |
| **Connect a coding agent** | Give Claude Code, Cursor and others access to Specs ([how](./specs-mcp.md)) | `/o/<organisation>/specs/connect-agent` |

At the top right of every page stand the bell with your notifications, **Help**, and your own menu.

The pages are light or dark as your device is. A choice of your own under **Appearance**, in the settings of **Cowork**,
counts here too.

**Account** in your own menu holds what is yours, in every organisation: **Profile and sessions**, **Notifications**
(what you are told about in the app and by email: [Notifications](./cloud-notifications.md)), **Deputies** (who approves
for you while you are away), **API tokens**, **Connected apps**, **Git accounts**, and **Data and privacy**.

The organisation's **Settings** are in the menu with the organisation's name at the top. What a project needs from there:

| Tab | What a project needs from it | Who changes it |
|---|---|---|
| **Members** | A colleague has to be in the organisation before you can add them to a project | Owners and Admins of the organisation |
| **Git** | The GitHub App, GitLab and the other Git servers whose repositories a project can connect | Owners and Admins of the organisation |
| **AI** | The AI connection that the agent works with, the models that people may choose, and what agents may spend | Owners and Admins of the organisation |
| **Connections** | SharePoint, Google Drive, Confluence, Notion, Jira, Figma and other systems, and the places to publish to | Owners and Admins of the organisation |
| **Knowledge** | Files that every project can read | Owners and Admins of the organisation |
| **Usage and plan** | What the agents cost and used this month, for the whole organisation | Everybody reads the plan; Owners and Admins the amounts |

## Names of before

Until the end of 2026 the pages of a project were tabs in one line, and some had other names. Old links still work.

| It was | Now |
|---|---|
| The tab Specs | **Requirements** |
| The tab Work items | **Work** |
| The tab Design | **Designs** |
| The tab Agent, the page Ask the agent | **Ask the agent** at the top right of every page, and **All conversations** under **All tools** |
| The tab History of a project | **What happened** under **All tools** |
| The workflow bar over a document | The line of the steps, and **More actions** |
| The tabs Suggestions, Checks and Analyze beside a document | **Comments** |
| The tab Approvals beside a document | **History** |

## When something goes wrong

- A place is missing in your menu: your role or your organisation does not have it. **Members** in the project's
  settings says which role you have and who the Owners and Admins are; they can change it.
- "Only the Owners and Admins of the project can open this page.": somebody sent you the address of a page that your
  role does not open. The page names whom you can ask, and opens by itself once you have the role.
- "Page not found" for a project: it does not exist in this organisation, or it is private and you have no role in
  it. Ask one of its Owners to add you. The page opens by itself once they did.
- Anything else: **Help > Report a problem** ([Get help](./cloud-help.md)).
