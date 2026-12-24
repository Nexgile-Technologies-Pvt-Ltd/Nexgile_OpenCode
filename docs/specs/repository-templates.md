# New repositories from a template

A new service starts with a repository. When it starts empty, everybody sets up the tests, the checks and the folders in
their own way, or not at all. An organisation says once which repositories new ones start from, and a project's admin
starts one from there: a person creates it on the Git host's own page, and Nexgile connects it and adds what belongs to
a new project (SCP-9, #1060).

**Nexgile does not create the repository, and it has no right to.** The person who presses the button on GitHub or
GitLab does, with their own account. That is deliberate ([why](#why-a-person-creates-it)).

## The list of templates

**Settings**, **Git**, **Repository templates** of an organisation. Every member reads it; owners and admins change it.
The card is there once a Git account is connected.

| Field | What it is |
|---|---|
| Git account | the connection the template is on: a GitHub App installation or a GitLab group or project |
| Repository | `owner/name`, on GitLab `group/name` with any groups between, or the address, with or without `.git` |
| What it is for | one line, shown to whoever chooses |
| Who may use it | the admins of a project, or owners and admins of the organisation only |

After **Save**, Nexgile asks the host and says what it found. The template is kept in every case:

| What the host says | What to do |
|---|---|
| It is a template | nothing |
| It is not marked as a template (GitHub) | an admin of that repository turns on **Template repository** in its settings on GitHub |
| Nexgile cannot see it | check the name, and that the App or the token may read it |
| No answer | try a new save later; the check runs again when somebody starts a repository |

There are at most 50 templates in an organisation. Removing one changes nothing about the repositories made from it.

### The rule for names

Under the list. A rule is a name with places in it; it is not a regular expression:

| In the rule | Stands for | Example |
|---|---|---|
| `*` | one or more letters, digits, `.`, `_` or `-` | `shop-*` takes `shop-orders`, not `shop-` |
| `{shop,billing}` | one of the choices | `{shop,billing}-*` takes `billing-api`, not `orders` |
| anything else | itself, with its upper and lower case | |

A rule can have 200 characters, and its choices can make 100 combinations. An empty field allows any name. The rule holds
for repositories started from a template here; Nexgile cannot stop anybody from creating others on the host.

## Start a repository

A project's settings, **Repositories**, **New repository from a template**, for people who manage the project's
repositories (its Admins and Owners).

1. **The form.** Choose the template, the account or group, a name and, if wanted, a description. While the person types,
   the name is compared with the rule and the host is asked whether it is taken, whether the template is one, and, for a
   person who linked their GitHub account, whether that account can open the template. What stops the person is said at the
   field. A host that does not answer stops nobody.
2. **The host's page.** **Open GitHub** opens GitHub's page for a new repository with the template, the owner, the name,
   the description and **Private** filled in ([GitHub's documentation of these
   addresses](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)).
   GitLab documents no such address, so the card shows the values to copy, and **Open GitLab** opens its page for a new
   project in the right group.
3. **Let Nexgile see it.** Only where the GitHub App was installed for chosen repositories: the new one has to be added
   to its list, unless the person ticked the App on GitHub's page.
4. **Connect.** Nexgile reads the repository, connects it to the project, and shows:
   - the default branch, and whether the host protects it;
   - a pull request with the product, steering and design documents, the features and the skills of the project, as **Export to
     repository** makes one ([repository](repository.md)): nothing is written to the default branch. The specs that are there
     already stay out, because they are about the project's other code; **Export** sends one when it belongs here;
   - the first work item, **Fill in what the template leaves open**, which names the repository and the template and has a list
     of what to look at;
   - a note when the host says that the repository was not made from the template. It is connected all the same.

The card stays until the repository is connected or given up. It is there after a reload and for the project's other
admins, at most 20 in a project. **Give up** changes nothing on the host.

The project's activity says who started a repository and who connected it, and the audit log has both with the person
(`specs.repository.creation_started`, `specs.repository.created_from_template`; [audit log](../cloud/audit-log.md)).

### When something does not work

| What the person sees | Why | What helps |
|---|---|---|
| GitHub does not offer the account, or refuses | Its members may not create repositories | An owner of the GitHub organisation allows it (**Member privileges**), or creates the repository with the same link |
| GitLab does not offer the group, or refuses | The person's role in the group may not create projects | An owner of the group gives a role that may, or creates the project |
| The template is not filled in on GitHub | The person's GitHub account cannot open it, or it is not marked as a template | An admin of the template gives access or marks it |
| The template is not in GitLab's list | It is not offered as a custom project template | An owner of the group offers it ([custom project templates](https://docs.gitlab.com/user/group/custom_project_templates/), GitLab Premium and Ultimate). On other plans, the person imports the template by its address on the same page |
| "Nexgile doesn't see … yet" on **Connect** | It was not created, has another name, or the App may not see it | Compare the name, and add the repository to the App's list |
| "belongs to another connected Git account" | Two connections of the organisation reach it | **Connect a repository** above, with the other account |
| No pull request | There is nothing to export yet, or the repository has no commit | Write a product document or add a first commit, then **Export to repository** |

If one of the documents rests on restricted sources, the first export does not start, because nobody is there to be asked. The page says so:
**Export** asks and sends them ([restricted-sources.md](restricted-sources.md)).

## The agent

Ask the agent and connected coding agents read the list with
[`list_repository_templates`](mcp.md#list_repository_templates): it may propose a template and a name, says whether the name
follows the rule, and gives the address that opens the form filled in. A person looks at it and goes on. No tool starts
or creates a repository.

## Why a person creates it

The first way is built; the second is not, and it stays that way until the owner of the product decides otherwise
(#850, "No new right").

| | A person on the host's page | Nexgile through the host's API |
|---|---|---|
| Right on GitHub | none | **Repository creation**: write, or **Administration**: write, and **Contents**: read on the template ([GitHub's table](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps), `POST /repos/{template_owner}/{template_repo}/generate`). **Administration** also deletes repositories and changes their protection |
| Right on GitLab | none | a token with the scope `api` whose role in the group may create projects; a custom template needs `use_custom_template`, Premium and Ultimate only ([GitLab's documentation](https://docs.gitlab.com/api/projects/)) |
| Every customer has to agree again | no | on GitHub yes: an App that asks for a new permission has it in an installation only once an owner there accepted it |
| Who created it, on the host | the person | the App |

`apps/platform-api/src/modules/git/github/permission-sets.ts` is the list of what a token may be asked for, and its test
fails when one of these rights is added.

## Switch off

`specs.repository_templates` ([kill switches](../runbooks/kill-switches.md#specsrepository_templates)). While it is off,
nobody starts or connects one and nobody changes the list; giving up and removing still work, and **Connect a repository**
connects one that was made meanwhile.

## Try it on the local stack

The fake GitHub has the page `/new`. `POST /_dev/repos/<owner>/<name>/template {"template": true}` marks a repository as a
template, and `POST /_dev/accounts/<login>/repository-creation {"allowed": false}` makes the page refuse
([local stack](../cloud/local-stack.md)). Tests:
`apps/platform-api/src/specs/__tests__/repository-templates.integration.ts` (both hosts) and
`apps/web/e2e/specs/specs-new-repository.e2e.ts`.
