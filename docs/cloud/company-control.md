# Who may do what, and what it may cost

As soon as several people work in one organisation, somebody asks who may start an agent, what a month may cost, and which rules hold for the code of the payments. This page says where an Owner or Admin decides that, and what each person finds on their own pages.

| You want | Use | Where |
| --- | --- | --- |
| Nobody spends more than a certain amount | A budget | **Settings**, **Usage and plan** |
| Somebody who approves and never starts an agent | A role of your own | **Settings**, **Roles** |
| The same for several people at once | A group | **Settings**, **Groups** |
| Stricter rules for some code, some people or some runs | A rule set | **Settings**, **Rule sets** |
| To see what you used yourself | Your own use | **Account**, **Usage** |
| A password that only your own commands get | A secret of your own | **Account**, **Secrets** |
| An agent that uses your account at a service | Your own sign-in | **Account**, **Connected apps** |

Nexgile turns these parts on for one organisation after the other. When you do not see a page that stands here, ask the person who looks after Nexgile for you.

## What always holds

- **The strictest counts.** Of several budgets, the first that is used up stops the work. Of several sets of rules, the stricter one counts for each single rule.
- **Nobody gives what they do not have.** Whoever makes a role puts only rights into it that they have themselves, and nobody says yes to their own request for more money.
- **A change holds within a minute.** That is so for an agent that works at that moment, too. Only a command that runs already keeps what it began with, and a machine changes its size when it starts the next time. A workspace that runs with an older version of Nexgile holds new kinds of rules only after its next start: the pages name it, and you stop it under **Workspaces** in the settings.
- **Every change can be looked up.** The **Audit log** says who changed what, and when.

## Budgets

A budget is an amount in US dollars for a day, a week or a month, whoever pays for the model. Without any budget nothing is stopped.

1. Open **Settings**, **Usage and plan**, and press **Add a budget**.
2. Choose whom it is for: the organisation together, each person, a group, or one person who needs more or less than the others.
3. Choose what it counts, everything or one kind of work, such as chats or reviews, and enter the amount. At 80 percent whoever it is for hears of it, unless you choose another number.

At the end of a budget the answer that was begun is finished, and nothing is lost. The next message waits, says whose budget it was and when it goes on, and goes on by itself. Reading, the editor, the terminal and Git go on all the time. Until then a person can go on with a model that costs nothing, where the workspace has one.

**What it went to** shows a month by group, person, repository, model or kind of work, and gives it to you as a file.

## When somebody needs more

Whoever comes near the end presses **Ask for more**, in the chat that waits or under **Account**, **Usage**: how much, until when, and what for.

- The person who decides about the budget of their group is asked, otherwise everybody who may change budgets. They answer under **Who asks for more**: yes, less, or no.
- After a yes, the work that waited goes on within half a minute.
- You can let everybody raise their own budget once a week by a small amount, without asking. That is off until you switch it on.

## Roles of your own

Everybody is an Owner, Admin, Editor or Viewer. A role of your own adds rights to that, so somebody who should have little is made a Viewer and gets a role with the few rights they need.

1. Open **Settings**, **Roles**, and press **New role**. Begin with one that is there, or with nothing. Look at the list first: **Auditor**, for somebody who only has to read the audit log, is there already, and no two roles have the same name.
2. Switch on what it allows. A right with a lock is one that you do not have yourself.
3. Press **Give to…** and choose people, groups or service tokens. **This role only** makes the people Viewers in the same step.

**What may somebody do?** shows all the rights of one person, and where each of them comes from. When you delete a role that somebody has, you say what they get instead.

Paying, the ways to sign in, and closing the organisation stay with the built-in roles.

## Groups

A group is a list of people with a name, such as "Payments". Give it a budget, a role or a rule set, and everybody in it has that, for as long as they are in it. Open **Settings**, **Groups**, and press **New group**. Groups that come from the directory of your company are there too. You change who is in them in the directory.

## Rule sets

What you choose for the whole organisation holds for everybody. A rule set makes it stricter for a part: a repository, a group, a workspace, a scheduled task, or work that comes from outside. It never allows more than the organisation does.

1. Open **Settings**, **Rule sets**. Two sets are ready to begin with: **Strict** and **Trying things out**.
2. Say only what has to be different: which models, what a person says yes to each time, which addresses, sources, skills and secrets, how many threads at once, how far something may be shared, how large the machine is.
3. Press **Give it to…** and choose where it holds.

**What holds here?** answers for a person and a workspace or repository which rule counts, and which set makes it so. When a rule keeps an agent from something, whoever asked for it reads the name of the set in the chat.

## Your own use

Under **Account**, **Usage** everybody sees what is left of their budgets, and where the money went: by day, by kind of work, by model, by workspace, and for each chat and thread. Nobody else sees the names of your chats or how long you worked. Whoever sees the use of the organisation reads one sum for each person and month, and an organisation can switch that off too.

When a budget gets low, a small sign at the box where you write says what is left. You can switch it off on the same page. Then it comes only near the end.

## Secrets of your own

A secret of a workspace is there for everybody who works in it. A secret of your own is there for your commands alone: those of your chats and threads, and of your own terminal.

1. Open **Account**, **Secrets**, and press **Add**. Give it the name that your programs read, such as `DATABASE_PASSWORD`, and the value.
2. Choose whether it is for every workspace that you work in, or for some of them, and until which day.

Nobody can read the value again, you neither. Work that a schedule or an event started has none of your secrets. Programs that you start can read them, so start only what you trust.

An Owner or Admin decides under **Settings**, **Secrets** whether people may have their own, which names are allowed, and whose value counts when the organisation has the same name. They see who has which, and never a value.

## Your own account at a source

A source of a workspace, such as a ticket system, usually has one sign-in for everybody. An Owner or Admin can change that on the page of the source under **Whose sign-in**:

| The choice | What the agent uses |
| --- | --- |
| **One for all** | The sign-in of the workspace |
| **Each their own** | The account of the person whose message it answers |
| **Own first, else to read** | That person's account where there is one. Otherwise the one of the workspace, only to read |

You sign in once, under **Account**, **Connected apps**, or on the card that comes in the chat when an agent needs it. Every workspace with that source then uses it for you, and for nobody else. So an agent never sees more at the service than you do.

## Other rules with a guide of their own

- [From which addresses people sign in](/guides/allowed-addresses)
- [What may go to a model](/guides/message-rules)
- [Which plugins people can use](/guides/plugin-rules)
- [Who sees which repository](/guides/repository-rights)
- [Work that starts by itself](/guides/automations)
- [All of this in files that a colleague reads first](/guides/settings-as-code)
