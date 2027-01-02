# Somebody has another name from today

After a wedding or a divorce, or because the law lets a person change their first name, somebody is called something else from one day on. This page says what changes by itself, what somebody changes by hand, and what keeps the old name, and why.

For the person it can mean much that nobody reads the old one. In Germany, a first name that was changed under the law on self-determination may not be made public or asked about without their consent, with some exceptions (§ 13 of the [SBGG](https://www.gesetze-im-internet.de/sbgg/__13.html), in German). In the European Union, everybody can ask that wrong data about them is corrected (Article 16 of the [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj)). This page is no legal advice.

- [What you do](#what-you-do)
- [What changes by itself](#what-changes-by-itself)
- [What keeps the old name](#what-keeps-the-old-name)
- [Look for the old name](#look-for-the-old-name)

## What you do

1. **Change the name where people sign in:** in the directory of your company, such as Microsoft Entra ID, Okta or Keycloak. Studio and each Runtime take the name from there.
2. **In a Runtime the name changes by itself,** within 15 minutes for somebody who is signed in, and for everybody else with their next sign-in.
3. **In Studio it changes with the next sign-in.** Ask the person to sign out and in again. Whoever signs in with a code by email changes the name themselves, under **Account**, **Your name**. With a sign-in service that name holds only until the next sign-in. What a [directory](../cloud/directory.md) sends to Studio changes no name of an account.
4. If the email address changes too, nothing has to be done: the person is known by their number at the sign-in service, not by the address. What they are responsible for, what waits for them, their access and their workspaces stay theirs.
5. [Look for the old name](#look-for-the-old-name) where people or agents have written it.

## What changes by itself

Both applications keep the number of a person and read their name when somebody looks. So from then on the new name stands on every page, in every list, in each answer of the API, in every file and every email that is made. This is also so for what the person did years ago, such as a release, an approval, a comment or a version: it says the name of today, and nobody can see there that it was another one.

What a [channel](channels.md) such as Slack or Microsoft Teams calls somebody comes from there, with the next message that they write.

Studio has some texts that hold the name itself. They get the new one within a minute or two, in every organisation that the person is in:

| Where | What |
| --- | --- |
| The messages of others | "Kim Roe gave you SHOP-19", as long as they are kept |
| Emails that wait | Such as the one of the next morning that puts several messages together |
| Mentions | "@Kim Roe" in a comment on a document, a ticket, a test case or a bug, and where such a comment is the source of a requirement. The comment does not count as edited |
| Who answered what | The note of an open point, a comment on it, the reason of a suggestion and the source of a requirement, where they come from the answers of people who were asked |
| Alerts of a page | "You told Kim Roe" |
| What somebody passed on | The list of what was left behind, for somebody who came back |

If somebody else in the organisation is called as the person was before, only that changes of which the program knows that it is about this person. What could mean either of the two stays.

An organisation that the person has left does not get to know the new name. It keeps what it knew.

## What keeps the old name

| What | Why | What you can do |
| --- | --- | --- |
| A signature on a version in Studio, and the paper of an approval with it | It says who signed, by the name of that day | A new signature, on the next version |
| A [release](release.md) of agents, and a version of the [rules of your organisation](content-rules.md) that a Runtime gets | It is signed, and says inside who released or approved it, by the email address of that day. Changed, the signature would be wrong | The next one has the address of today |
| The text that somebody saw when they said yes or no to an [approval](approvals.md) | The record keeps it word for word, because it proves what the yes was for. A name can stand in it, such as of a colleague who was asked back | Nothing. It goes with the data of its case |
| A run that had begun already and speaks of its person ([`${run.person.name}`](expressions.md)) | All steps of a run speak of the same, also after weeks of waiting | For a letter that goes out after an [approval](approvals.md), whoever approves reads the name before |
| A commit at your Git host | It has the name and the address that the host had then. It cannot be changed without changing every commit after it | Change the name at the Git host. New commits have it. Some hosts show the account of today beside old commits |
| Emails and files that went out | They are not with us any more | Send or save them again |
| Notes on the picture of a workflow | A note is a [file of the project](notes.md), with the name of whoever wrote it on that day. Earlier versions of a project never change | Change it in the file. The version of today is without the old name then |
| What people wrote themselves | Without the "@", a name is a word like another | [Look for it](#look-for-the-old-name) |
| Texts that an agent read, wrote or remembers | The same | [Look for it](#look-for-the-old-name) |
| The [report of use over all Runtimes](all-runtimes.md), for a time before the change | The Runtimes told the name of each day | For a time that ends after the change, the new name stands at all of it. With another email address too, the report has two lines for the person, because it finds them by it |
| Backups | They are as on their day | They go after their time |

The [record](record.md) of a Runtime and the audit log of Studio hold numbers of people where they say who did something. They need no change, and their proof stays whole. What somebody typed as a reason stays there for ever. So does the name of somebody without an account who was [asked by email](outside-answers.md), because there it says who was asked.

## Look for the old name

- **In a Runtime,** on the page [Requests of people](requests-of-people.md): note a request to correct something, and write the old name under **What to look for**. The program looks through the cases, conversations, memories, documents and other places of the area, and leads to each. Somebody with the role Operator decides for each thing. When the request is over, both names are deleted from it.
- **What agents remember about a person,** they can read, put right and delete themselves, under [What is kept about me](memory.md#what-is-kept-about-me).
- **In Studio,** with the search over documents, tickets and knowledge. Change what you find, as you would any other text.
- **In the files of your agents:** an instruction that says "send it to Kim Before" is a text like another. Search the project for it, and make a release.
