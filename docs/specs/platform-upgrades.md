# Platform upgrades: what an upgrade of SAP or Salesforce does to your project

Salesforce brings a new release three times a year, SAP
[a new version of S/4HANA every two years](https://news.sap.com/2022/09/new-sap-s4hana-release-maintenance-strategy/). Each time a team asks the
same three things: what did we build ourselves, which of it does the upgrade touch, and what do we test?

Open a project's **Features** and choose **SAP and Salesforce** (`…/specs/<KEY>/upgrades`).

**What it does not do:** it never says that a component is safe. A component that the vendor's notes do not name is listed as
**Not named**. The notes can be incomplete, or say it in other words. It also knows only what is in the connected repositories,
and it reads neither your SAP system nor your Salesforce org.

## What the project has

Connect the repository with your files, or [upload them as an archive](../cloud/code-upload.md), then choose **Read the repositories**. Two kinds of files are known:

- **Salesforce**: what Salesforce's command line retrieves (`force-app/main/default/…`), and the older format (`src/classes/…`);
- **SAP**: what [abapGit](https://abapgit.org) writes (`zcl_order.clas.abap`, `zorder.tabl.xml`), and plain `.abap` files.

Each component is there once, however many files it has, and in one of three classes: **Standard** came with the platform or an
installed package, **Configured** was set up on screens, **Custom** is a program or an automation of the team. Within these, the
page sorts by the way something was made, because that says most about an upgrade:

| Salesforce | Class | Risk | Why |
| --- | --- | --- | --- |
| Standard component | Standard | Low | Salesforce keeps it working |
| From an installed package | Standard | Medium | Its maker has to bring it up to date |
| Settings: fields, rules, layouts, rights | Configured | Low | An upgrade takes them along |
| Flow | Custom | Medium | Runs as the version it was saved with; what it calls can change |
| Workflow rule or Process Builder | Custom | High | [Without support since 31 December 2025](https://help.salesforce.com/s/articleView?id=001096524&type=1) |
| Apex class, Apex trigger | Custom | Medium | Runs as the version it was saved with; methods it calls can go away |
| Page or component: Visualforce, Aura, Lightning | Custom | Medium | Browsers, styles and the parts of Salesforce it uses change |

| SAP | Class | Risk | Why |
| --- | --- | --- | --- |
| Object of SAP | Standard | Medium | It is in the repository without a sign of what was done to it |
| Settings and texts | Configured | Low | An upgrade takes them along |
| Extension at a place of SAP: BAdI, append structure, extended view | Custom | Low | SAP made the place for it and keeps it |
| Customer or user exit | Custom | Medium | SAP keeps most of them, but not all in S/4HANA |
| Own program | Custom | Medium | Works as long as what it uses of SAP does |
| Enhancement in code of SAP | Custom | High | Has to be adjusted when SAP changes the program |
| Changed code of SAP | Custom | High | Each upgrade writes over it |
| Copy of a program of SAP | Custom | High | Does not get what SAP mends in the original |

The order for SAP follows SAP's own levels of a
[clean core](https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/): released places first, changes of
SAP's own code last. A package in the repository counts as **Settings and texts**, whatever it is called: only the team's own packages
are there.

**Change the risk** when it is another one in your project. A reason is needed, and the page shows it with your name.
When somebody else changed it while your dialog was open, the dialog shows what they said, and you save again to replace it.

A repository that could not be read, or only a part of it, is named above everything else, since a missing component would
otherwise look like none. Up to 10,000 files of a repository and 20,000 components of a project are kept. Nexgile keeps names,
never a line of your code.

### Versions of the Salesforce API

Two things have a version, and the page keeps them apart:

- **A call** to an address with a version (`/services/data/v30.0/`) stops when Salesforce retires the version. Each has its file
  and line.
- **What a class, a page or a flow was saved with** (`apiVersion`) goes on running when the version is retired
  ([Salesforce's own words](https://help.salesforce.com/s/articleView?id=000389618&language=en_US&type=1)). An old one is worth
  a look and no reason for alarm.

The versions come from
[Salesforce's table](https://developer.salesforce.com/docs/atlas.en-us.api_meta.meta/api_meta/meta_api_eol.htm). The page
says on which day the two were last compared. Calls are looked for in the files of the components above and nowhere else: a
program of yours that calls Salesforce, such as a script or a Java service, is not read here, whether its repository is connected or not.
Search your code for `/services/data/v` as well.

## An upgrade

Put the vendor's notes into the project's or the organisation's [knowledge](knowledge-sources.md): Salesforce's release notes,
SAP's simplification list, a readme file. Then choose **New upgrade**, with a name, the planned day and up to 20 of these files.

The repositories are read again, and each component is held against the notes by name: classes and methods, objects and fields,
tags, function modules, programs, tables, transactions. Your settings in an object of the vendor, such as the entries of a table
of SAP, are found by the name of that object, too, and so are an enhancement in a program of SAP and a copy of one. A repository whose Git host does not answer is asked again for about five minutes;
then the page names it and goes on with the others.

| List | Meaning |
| --- | --- |
| **Touched** | The notes say that something it uses goes away ("retired", "no longer supported", "removed", "eliminated", "replaced by"; in the notes of SAP also "not available"), or somebody said so |
| **May be touched** | The notes speak of something it uses, also when they only say that it has changed ("has 23 digits and no longer 15") |
| **Not named** | The notes name nothing it uses. **That does not say that it goes on working** |
| **Nothing to do** | A person looked at it and said why |

Each name is a link to its passage in the notes. A word that is also a common word counts only when the notes clearly mean the
object ("the Account object"). No AI is asked for this part, so the same notes and files always give the same lists.

- **Say what you know** puts a component into another list, with a reason. Your word counts over what was found until the component,
  or what the notes say of it, changes. Then it is under **Needs another look**, and "Nothing to do" no longer counts.
- **Ask the agent** reads the notes to the end and finds what they say in other words. It has to give the passage for each
  component, word for word, and what it adds is marked as the agent's. It can say "Touched" or "May be touched", never
  "Nothing to do", and it changes nothing that a person said.
- The notes are read with the rights of whoever starts the comparison. A file that you cannot open has no name for you, and of what
  it names you see only how many there are.

### The next upgrade

Start a new upgrade for the next release. The one before closes and stays as it was, and the new one says what is **new**,
**changed** and **gone** since. So nobody goes through the whole list a second time: choose **New since …** under **Show**. Of a
repository that was not read whole now or then, the page says that it cannot tell.

## What to test

**Show the test plan** starts from the components that are touched or may be touched, the riskiest first:

- **Test cases to run**: those of the [features](features.md) that the components belong to. **Make a test run** fills in a
  [test run](tests.md) with the active ones. Change it before you create it;
- **Rules that no case checks**, when the rule's code is in a touched component;
- **Features without a test case**;
- **Components that no feature knows**: no feature document links their files, so nobody can tell from here what to test.

A component belongs to a feature when a rule of the feature rests on lines of its files, or when the feature links one of them.
[Reverse engineering](reverse-engineering.md) makes these links. The plan follows the documents: open it again after a change.

## Who may do what

| | Viewer, Commenter | Editor and up |
| --- | --- | --- |
| See components, upgrades, lists and the test plan | Yes | Yes |
| Read the repositories, change a risk, start, change or delete an upgrade, say what they know of a component | No | Yes |
| Add what the agent finds | No | Yes |

People who are only invited to a part of the project, and guests, do not see the page. A person can have the repositories read 20
times an hour, and a project has up to 50 upgrades. The audit log has each change without names of components and without
reasons. When a knowledge file is [removed from everywhere](removed-files.md), what an upgrade took from it is listed there too.

Your administrators can turn this off (`specs.platform_upgrades`,
[../runbooks/kill-switches.md](../runbooks/kill-switches.md#specsplatform_upgrades)). Everything that was read and said stays to
read.
