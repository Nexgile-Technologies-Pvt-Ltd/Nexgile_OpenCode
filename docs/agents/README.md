# Business agents: the guide

A company writes down how it works: who gets a refund, which invoice may be paid, who has to agree. Nexgile makes agents out of that. They read a case, look into the systems of the company, and act within limits that people have set. This page says who does what, and leads to the page for your role.

Two programs belong together:

| Program | What people do there | Where it runs |
| --- | --- | --- |
| **Studio** | Make an agent: write down what counts, try it, test it, release it | On the address of your Nexgile account, under **Studio** |
| **The Runtime** and its page, **the Console** | Let agents work: install a release, agree to what it asks, stop it, read what it did | On a server of your company, at an address that your administrator gives you |

What there is today, what is switched off and why, and how it was tried stands on [one page](what-is-there.md).

The Runtime works without a line to Studio. Whoever writes code can also make an agent without Studio, as files in Git.

Nobody has to begin with an empty page: Studio's [app store](app-store.md) has whole projects that work, for seven areas of work and for six industries, and those that your own people put in. Organisations can [give projects to each other](given-projects.md) there, once a person at Nexgile has read them.
The first time you open Studio, a [short tour](tours.md) offers to go with you from one of them to a first try. You find it again under **Help**.
Before you build one, look whether your company has it already: [all agents](agents-list.md) of every project stand in one list.
What an agent has to know for a task is a [skill](skills.md), with files and programs beside its text. What holds for the whole company, such as how it writes to customers, is written once: [shared texts](shared-texts.md). What a word, a number or a table of the company means is taken from [its map](from-company-map.md), and given to it. What belongs to one department and is needed by others is called, not copied: [flows and agents of other packages](other-packages.md). A project can be for
only some people and groups: [members of a project](project-members.md). During an audit it can be [locked](project-locks.md). Several people who work on it at the same time
each take a [branch](branches.md) of it, and [bring one into another](bring-into.md) on the [way from development to live](ways.md).
A large company divides its work into [units](units.md), each with its own people, projects and Runtimes.
Who has no Runtime yet can ask for one that Nexgile runs for two weeks, with made-up data, where the installation offers it: [try it hosted by Nexgile](trial-runtime.md).
Who wants no machines of their own for real work either can order one there: [a Runtime that Nexgile runs](hosted-runtime.md), in a region that they choose, with their own sign-in service and, if they want, their own key.

[One page](all-runtimes.md) has the numbers of all Runtimes, and says who answers for what. Another one says [who builds](who-builds.md): what people made and changed, released and tried.
Above the [audit log](audit-overview.md) stands what is unusual in it, each with why, and until when it is whole.
The list of the [members](members.md) says who was here last when, and what each one uses.
A works council asks what of all this is about one person, and how you switch it off: [what the program shows of single people](single-people.md).
After a wedding, or because the law lets somebody change their first name: [somebody has another name from today](another-name.md).
A build server or a script can do the same with a token: [Studio for programs](studio-for-programs.md) and [from a build server](build-server.md).

## Your page

| You | Your role | Your page |
| --- | --- | --- |
| know how the work is done, and want an agent to do a part of it | Expert | [Make an agent out of a procedure](guide/expert.md) |
| write code, and want types, tests and Git | Engineer | [Make an agent in TypeScript](guide/engineer.md) |
| say yes or no before a version may work for real | Reviewer | [Approve and sign a release](guide/reviewer.md) |
| are asked by an agent before it does something | Approver | [Decide about a request](guide/approver.md) |
| install agents, watch them and stop them | Operator | [Run agents](guide/operator.md) |
| check afterwards what happened | Auditor | [Read the record](guide/auditor.md) |
| are new here, and want to go the whole way once | Everybody | [Your first week](guide/first-week.md) |

One person can have several roles. Two things always need two people: a release is approved by somebody who wrote nothing in it, and money that is gone for good is agreed to by somebody who did not start the case.

An agent did well for months and makes a mistake now? Operator, builder and head of the unit repair it together, and look again at the cases that it has done wrong: [When an agent gets worse](guide/when-an-agent-gets-worse.md).

## How a case goes

1. An **expert** gives Studio the written procedure. Studio proposes a map of the business and a workflow. The expert reads both and approves each entry of the map.
2. A **reviewer** approves the entries that need a second person, then the release, and signs it.
3. An **operator** installs the release in an area of the Runtime and activates it.
4. A customer writes. The agent reads the letter and looks into your systems. A rule decides, and what is within the limits is done at once.
5. What is above a limit waits. An **approver** gets an email and says yes or no, on a phone if they like.
6. An **auditor** reads who decided what, and checks that nobody changed the record.
7. The procedure changes. What rests on the old sentence is not used any more, until the expert has put the new one into the next version.

The journeys in [The acceptance](acceptance.md) play all of this from the first to the last step.

## Words

| Word | Means |
| --- | --- |
| Business map | What your business consists of, in words that people read: objects (an invoice), links between them, what an agent may read, what it may do, and the rules. Each entry has an owner and a source, such as a sentence of a procedure |
| Number with one meaning | A number that everybody in the company works out in the same way, such as turnover: its formula, which rows count, its unit, its owner and one known answer ([questions.md](questions.md)) |
| Question about tables | A question to an agent in everyday words, such as "How did turnover change by month?". A model writes the query over the words of the business map, and a program holds it against the map before the database hears of it. The answer shows the lines, only those that this person may see, and how it was asked ([questions.md](questions.md#let-an-agent-ask)) |
| Workflow | The steps of a case, and who does each: a system, an agent, a rule or a person |
| Package | The map, the workflow, the agents and their tests, as files. A **release** is a package with a number and a signature. It never changes |
| Judge | Says in a test how good a text of an agent is, with points and a reason: whether a refund letter is complete, or friendly. It is a program or a model, never the one that wrote the text ([Judges](judges.md)) |
| Test that compares groups | Runs the same cases with other names, ages and addresses, and says whether groups of made-up people are treated alike ([Tests that compare groups](fairness-tests.md)) |
| Simulated user | Somebody who does not exist. A model plays them and talks with an agent, before real people do ([simulated-users.md](simulated-users.md)) |
| Area | A part of your company in the Runtime, such as finance. It has its own people, systems and limits |
| Limit | How much an action may do for a case, a day or an area. Code checks it, never a model |
| Approval | The yes of a person, for exactly the values that stand on the page |
| Sealed box | A closed place in which a program runs alone, without the network, without rights and without secrets, and which is gone afterwards ([sealed-box.md](sealed-box.md)) |
| Conversation | What a person and an agent write to each other, message after message. Only that person sees it ([conversations.md](conversations.md)) |
| Visitor | Somebody without an account who talks with an agent on a website. Everybody of them has the role `role:visitor` and no other ([public-agents.md](public-agents.md)) |
| Sheet | What an agent puts beside a conversation: a chart, a table, a document, a page. Each change is a version of its own ([sheets.md](sheets.md)) |
| Page for employees | The pages at `/work` for whoever looks after no agent: Chat, Forms and My cases ([work.md](work.md)) |
| Person outside | Somebody without an account, such as a customer, who answers one question over a link and a code ([outside-answers.md](outside-answers.md)) |
| Channel | A chat program in which people talk with the agents of an area, through a bot ([channels.md](channels.md)) |

Words for parts that are being built, such as knowledge base, stand with their German words in [new parts](new-parts.md#words).

## What the product does not do

- **No model decides about money, rights or an approval.** A model reads, compares and proposes. Rules, limits and people decide. If your procedure has no rule for something, the agent asks a person.
- **It does not make a bad procedure good.** An agent does what is approved. A wrong limit that two people have approved is a wrong limit.
- **It does not know that a sentence is wrong.** It notices that a source has changed, not that it never was right.
- **It does not keep your business data.** It reads your systems when a case needs it, and leaves them where they are. What a case has read stands in its record, for as long as your settings say.
- **It does not repair your systems.** When one does not answer, the work waits. When nobody can say whether an action happened, it asks a person and does not try again by itself.
- **It takes nothing back by itself.** An operator can take back an action for which the package has a way back. What is final, such as money that was sent, stays.
- **It does not promise that a text from outside is harmless.** It marks such texts and stops much of what looks like an order in them. What holds an agent back are its limits and the people it has to ask. [What can still happen](security.md) stands on a page of its own.
- **It does not hold what goes beside it.** A program that has the password of a business system does not need the Runtime to use it.
- **It does not train a model** with your cases, and it brings no model. You choose the vendor, or a model in your own network, and what they do with your data is in your contract with them.
- **It does not replace the review of your lawyers.** Which cases a person has to decide, your company says.

What is not there yet, although you may look for it:

- **Tests of your own functions from Studio.** A package that calls [a function of yours](workers.md) is tested at a terminal with [`nexgile-agents test`](tests.md#your-own-functions), and not with the button in Studio.
- **Studio in other languages.** Studio's pages are in English. Your procedures, your questions and what agents write can be in any language, and the Console is in English and German.

## For those who set it up

[Install the Runtime](install.md), [how large it has to be](sizing.md), [backup, and what happens after a restore](restore.md), [a copy to try something, and a new address](copies.md), [another sign-in service, or another email address for everybody](change-sign-in.md), [when a system is not as it was](changed-systems.md), [an area that nobody needs any more, and the end of a Runtime](close-an-area.md), [a part of the company goes to somebody else](part-of-a-company.md), [settings](runtime.md), [what each line of its log means, and what to do](log.md), [what stands on the page Problems, and when it goes](problems.md), [what you send when you ask somebody for help](report.md), [settings that administrators change in the Console](area-settings.md), [connections to business systems](connections.md), [one agent and several accounts at the same system](connection-choices.md), [one page for all secrets](named-secrets.md), [schedules that people change on a page](schedules.md), [one letter to two of your addresses](the-same-letter.md), [a letter that says nothing but "Thank you!"](only-thanks.md), [somebody answers with 👍 and nothing else](only-a-sign.md), [the warning that your mail server writes above a letter](warnings-above-a-letter.md), [a run that failed is tried again](tries.md), [the gRPC interface for programs](grpc.md), [a key for one example, and an agent as a tool over MCP](ready-code.md), [addresses for the events of any system](event-addresses.md), [budgets for a day, a week and a month](budgets.md), [reports of what agents cost, by the month](usage.md), [alerts by email, in a chat and to another program](alerts.md), [questions about runs in plain language](run-questions.md), [scores for real work](quality.md), [from a real case to a test](case-tests.md), [look again at runs that are done](rechecks.md), [improve an agent from what went wrong](improve.md), [what can go wrong and what holds it back](security.md), [hide names, addresses and the numbers of a person from a model](personal-data.md), [answer what people ask about their own data](requests-of-people.md), [keep to it when somebody says no to agents](said-no.md), [what agents have promised by a day, and nobody has in hand](promises.md), [see which mails of agents came back as undeliverable](came-back.md), [hear at once of a letter that says that somebody was hurt, or that data is in the wrong hands](danger-in-a-letter.md), [or that somebody has died](somebody-has-died.md), [or that a person is to answer and no machine](for-a-person.md), [what stands in a letter that is attached](letters-in-files.md), [a test that would write to a real customer](only-a-test.md), [find the wrong address of an email, and people who would read each other's](who-gets-it.md), [decide once about a letter with several things wrong](several-reasons.md), [hold back how many messages one person gets](messages-to-one.md), [say below each email which company writes](below-emails.md), [let no agent wake a customer at night](night-rest.md), [reach the right telephone in the right country, and no number that costs more](telephone-numbers.md), [send no stars that nobody makes bold, and no text message that is paid for three times](as-it-arrives.md), [hear what a file says beside its pages before a customer gets it](more-than-its-pages.md), [keep texts with a class such as PROTECTED to some models, systems and people](classes-of-information.md), [look for hate, threats, sexual content and self-harm](harmful-content.md), [let an agent speak about its topics alone, and stop texts without sense](only-these-topics.md), [let a model judge texts by rules in words, for laws and standards and of your own](checks-by-a-model.md), [ask a server of your own company before something goes on](company-checks.md), [write one set of content rules for the whole organization](content-rules.md), [let programs with a model of their own ask the same checks before and after](checks-for-programs.md), [switch on ready rules for SOC 2, ISO 27001, PCI DSS, the EU AI Act, the GDPR, HIPAA and finance, see what is missing, and save a report for an auditor](rules-for-laws.md), [collect the papers for an IRAP assessor](papers-for-an-assessor.md) ([every point of the three standards](points-of-standards.md)), [let every sentence of an answer rest on a source](sources-of-answers.md), [a letter that nobody has finished](unfinished-letters.md), [the language of whoever reads it](their-language.md), [a letter that says "tomorrow" and goes out three days later](days-that-move.md), [new terms that hold from 1 January, and an order of December](which-day-counts.md), [a letter that says a receipt is attached, and none came](not-attached.md), [somebody who writes for their mother](for-somebody-else.md), [a customer writes that they have paid, or sent something back, and your systems say something else](their-word.md), [an agent writes that the lamp is on its way, and at the order stands that it is packed](how-it-stands.md), [somebody who does not want to be called](how-to-reach.md), [a reminder to somebody whose own letter still waits](letters-that-wait.md), [a cancellation that came in on 30 November, and is booked for 2 December](came-in.md), [two customers who get the same appointment](appointments.md), [an answer to `noreply@`, where nobody ever reads it](nobody-reads-it.md), [a customer's letter that a colleague passes on](passed-on.md), [an answer that is an invitation](invitations.md), [three customers with one name](one-of-several.md), [something of another customer in a letter](of-somebody-else.md), [something for colleagues in a letter to a customer](for-colleagues.md), [a right number that is the wrong amount](right-amounts.md), ["your colleague promised me 200 euros"](said-to-be-promised.md), ["as a thank you, you get 20 % off"](what-an-agent-gives-away.md), [what somebody has changed by hand](changed-by-hand.md), [the system says "done", and something else stands there](kept-otherwise.md), [use the content filter of your cloud](cloud-checks.md), [bring it back from a backup](restore.md), [change its keys and passwords](change-secrets.md), [connect it with Studio](connect-studio.md), [offer Runtimes for trials](trial-runtime-operators.md), [let people talk with agents in their chat program](channels.md), [in Microsoft Teams](teams-channel.md), [in Slack](slack-channel.md), [in Telegram](telegram-channel.md), [let customers and auditors answer without an account](outside-answers.md), [give emails the design of your organisation](mail-designs.md), [let runs begin with files, and look for viruses in them](files.md), [open files that need a password](locked-files.md), [fill templates of Word, Excel and PowerPoint](written-files.md), [let agents read long lists in a short form that costs less](short-lists.md), [encrypt, open, sign and check files and values](protect.md), [have a model make pictures](pictures.md), [fetch files from ServiceNow, SharePoint and a server, and put them there](file-places.md), [let other programs follow runs and be called](programs.md), [libraries for your programs](program-libraries.md) in Python, TypeScript, Java and C#, [a client in any other language](programs-from-the-api.md), [let agents ask those of suppliers and customers](other-agents.md), [let theirs ask yours](asked-by-others.md), [let programs run in sealed boxes](sealed-box.md), [or in an account at E2B that you have already](outside-places.md), [let agents calculate with code and draw charts](calculate.md), [give an agent a computer of its own](computer.md), [decide and rank with a score, and try until it is good enough](scores.md), [let an agent plan its work and share it out](plans.md), [let an agent work on a computer of its own, watched by people](computer.md), [let agents search by meaning](search.md). To try everything on one machine: [the local stack](local-stack.md), with [made-up chat, mail, calendar and file services](made-up-apps.md). For whoever builds a new part: [what was decided, how it is switched on, and which files have to change](new-parts.md).

For whoever works on a question over several systems: [Lumina Lamps, a made-up company whose truth is known](made-up-company.md), [how right the company map is, measured with it](company-map-measured.md), [how the parts of such a question are put together](questions-across.md), and [how records are matched that have no common number](matching.md).

For whoever adds an outside system: [how it comes into the catalogue of ready connections](ready-connections.md), and [how to check it with a real account](check-a-connection.md).

For whoever makes a release: [the libraries and the kits on npm, PyPI, Maven Central and NuGet](publish-libraries.md).

For whoever connects one: [systems for customers and tickets](customer-systems.md), [systems for issues, pages and tasks](work-systems.md), [SAP S/4HANA, Stripe and Shopify](finance-systems.md), [Workday and SAP SuccessFactors](people-systems.md), [Box and Dropbox](file-systems.md), [Docusign](signature-systems.md), [work in Excel](excel.md), [work in Teams](microsoft-teams.md), [work in SharePoint](microsoft-sharepoint.md), [Google Docs and Google Tasks](google-docs.md), [Slack, Discord, Telegram and Calendly](message-systems.md), [Google Maps, LinkedIn and Apollo](visit-systems.md), [X, YouTube, Instagram and Instantly](social-systems.md), [n8n, Contentful, Algolia, arXiv and Hacker News](content-systems.md).
