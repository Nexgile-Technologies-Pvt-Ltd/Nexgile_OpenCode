# The members, and what each one uses

"Who still needs a seat? Who has not been here for three months? Who builds the most?" The page **Settings**, **Members** answers it, for Owners and Admins. Everybody else sees names and roles there, as before, and gets nothing more from the route either.

A [role of your own](../cloud/roles.md) with the right to look after the people opens it too. Whoever has it without the right to invite sees the members, and no invitation: neither in the list, nor in the numbers above it, nor in the file. The seats that invitations hold are counted all the same.

It is there with the switch [**Large organisations**](new-parts.md) (`studio.gaps.org`). Without it, the page is a list of names and roles, and no day on which somebody was here is written down.

## Read it

1. **The numbers above the list**: the members, those who were active in the last 30 days, those who have never signed in, memberships that end by themselves in the next 30 days, and the seats that are used. Press one, and the list shows only them. Press it again to take the filter back.
2. **The list** has members and the invitations that nobody has taken yet. Search by name or email address, filter by any column, and press the head of a column to sort by it. The address of the page keeps all of it: send it to another Admin, and they see the same. The button at the end of a row has what you may do with this one person.
3. **Columns** chooses what stands there. Each of you chooses for yourself, and the browser keeps it.
4. **Save as CSV** saves everybody whom the filters leave, with the columns that you see. That it was saved, with which columns and how many people, stands in the [audit log](../cloud/audit-log.md).

| Column | What it says |
| --- | --- |
| Last sign-in | The day of the last sign-in with which they opened **this** organisation, and how they did it: with their Nexgile account, a code by email, the single sign-on of the company, or an app such as Claude Code. Of somebody who uses nothing but an API token, the last day of the token |
| Last active | The last day on which they, an app or a token of theirs did anything here. Never a time |
| Projects | Projects of Studio that they have a right on by name, or have saved something in |
| Looks after | [Agents](agents-list.md), sources of knowledge and documents that they answer for. Knowledge bases that an area of a Runtime keeps belong to its Console, and are not counted here |
| Tries, Releases | In the last 30 days, in [Studio](who-builds.md) |
| Answers of the assistant | Of [the assistant of Studio](assistant.md), in the last 30 days |
| Tokens, Cost | What models have read and written for them in all products of Nexgile, in the last 30 days, and what it cost at list prices |
| Open tasks | Tasks of projects and problems of agents that are given to them and not done |
| Runs | In the last 30 days, in Runtimes that [tell Studio their use by person](all-runtimes.md). Without such a Runtime the column is not offered |
| Role, Way to sign in, Invited by, Member since, Ends on | As they say |

**Two people with the same name** are told apart by what everybody may know of them, "Anna Berg (Editor, since 3 Mar 2026)": wherever somebody is chosen, such as the next owner of the organisation or of a workspace, and in the lists that name people, such as the costs of each person, the audit log, the workspaces, the tokens and the previews. Where somebody decides about the money of one person, such as who asks for a higher limit, it stands there also when the other one is not on the page. Their address is for Owners and Admins, so it is not put into a name.

A number counts only what **you** may open: a [project that is shut to you](project-members.md) is in none of them, and neither is a document that you may not read. So two Admins can see different numbers.

**"Not since 31 Dec".** The days are written down since the day that stands below the list. Whoever has not been here since then may have been here before, so the list does not call them "never". The filter for "over 90 days ago" leaves them out until the days are older than that.

## One person

Press a name. A card below the list shows their last six months: tries, releases and cost. **All about them** opens the page of the person, with every number month by month, the projects that they work in and the agents that they look after.

## Several at once

Tick up to 100 people. A bar then stands at the lower edge of the window and says how many it are (on a phone, its button **What to do** opens the same choices):

- **Remind of the invitation** sends it again, with a new link that is good for 7 days. The old link stops working.
- **Change the role**, **Set an end**, **Take out**.

Before anything happens, you read what follows for each of them, what those who are taken out leave behind, and why somebody stays as they are: it is yourself or the last owner, their role is one that you may not change or give, they have it already, no seat is left, or the address got its three invitation emails of the day. The same rules and limits hold as for one person alone, and each change is a line of its own in the audit log. If one cannot be done, the others are done all the same, and the page says which.

What somebody looks after does not go with them. [Pass it on](../specs/handover.md) first, one person at a time, or somebody finds it later without anyone who answers for it.

## Show what single people do

**In some countries, a works council has to agree before a company looks at what single people do.** Ask it first, or switch it off until it has agreed: **Show what single people do**, below the list. It is the same switch as the one of [who builds](who-builds.md), and it counts for the whole organisation at once.

While it is off:

- The columns about what people do are gone, from the page, the file and the route. Role, what they look after, who invited them, since when and until when stay.
- Nobody has a page of their own here.
- "What each person used this month" under **Usage and plan** ([budgets](../cloud/budgets.md#what-a-person-used)) lists nobody. What stands beside a budget of one person stays, because the budget counts it.
- **Nothing more is written down**, and the days that were are deleted at once. When you switch it on again, they begin on that day: the first ones stand in the list within ten minutes.

[What the program shows of single people](single-people.md) has the same for everything else in Studio and in the Runtime, for a talk with a works council.

A member [has another name from today](another-name.md): the list, and everything that they did, has it after their next sign-in.

There is no time of day, no click, no address and no device in any of it, and nothing about what somebody does in another organisation. Who [asks for their data](../privacy/data-inventory.md) gets their own days with it.

## For programs

With an API token that has `members:write`, of an Owner or an Admin: `GET /api/v1/orgs/<organisation>/people?where=active:over90d&columns=role,active,cost`, one page of 50 after the other, or `/people/file` for all as CSV. The [routes](../cloud/organisations-and-roles.md) and the [API](../cloud/rest-api.md) say the rest.
