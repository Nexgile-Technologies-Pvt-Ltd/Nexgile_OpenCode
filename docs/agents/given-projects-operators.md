# Check projects that go to other organisations

This page is for whoever runs an installation of Nexgile, and for the people there who read a [project before every organisation gets it](given-projects.md).

**It is built and tested, and switched on nowhere.** Two things must both be there: at least one person who checks (`STUDIO_GIVEN_CHECKERS`), and the switch `studio.given_projects`. While nobody is named, the
switch does nothing.

## Before you open it

These are decisions that no setting makes for you:

- **Terms.** Who may give something, under which licences, that a yes is no promise, and what happens to a project that harms somebody.
- **Time.** Somebody reads every version of every project. Say in how many days, and hold it.
- **Who.** At least two people, because nobody decides about their own work. They read texts of customers before these are public, so they need the same duties as everybody else with that access.

## The steps

1. Set the addresses of their accounts on every process of platform-api, separated by commas, and start it again:

   ```sh
   STUDIO_GIVEN_CHECKERS=first.person@example.com,second.person@example.com
   ```

   An address counts only when the account has proved it. The program does not start with one that is none.
2. Let one of them open `/given-projects`. Everybody else finds nothing there.
3. Open the switch, for some organisations first:

   ```sh
   bun run admin flags set studio.given_projects --enabled true --allow-org <slug> --reason "<text>" --operator <email>
   ```

   For everybody `--percent 100`. `studio.enabled` and `studio.gaps.lib` have to be open too.

To close it again: [the runbook](../runbooks/kill-switches.md#studiogiven_projects).

## Read a project

You get an email when something waits, and when somebody reports something. The page `/given-projects` has four lists: **waiting** with the one on top that waits longest, **reported**, **there** and **ended**.

A program has looked before you, and nothing with a secret, a script or the name of a member comes as far as you. What it was not sure about stands on top of the page, with file and line. Then read:

1. **What it says it does, and what it does.** The words on the card must be true for its flow and its agents.
2. **Every file, or what is different** from the version that everybody sees. An order to the model can stand in a rule, in a table, in an example of a test, or in a text for customers. Ask of each sentence whom it speaks to.
3. **What an agent may do.** An action that sends, pays or deletes needs a rule before it and a person where it matters.
4. **Names.** A customer, a supplier or a real person is no known shape. The program finds only the members of the organisation and email addresses.
5. **Whether it is theirs.** A text that looks like a book, a standard or another company's manual does not go out.
6. **Its tests.** The page says when nobody has run them. Try it in a Runtime of your own if you are not sure. Never in one that belongs to a customer.

Say **yes**, or **no** with a reason that helps them to mend it. They read your words, and never your name. Nobody can say yes to what they sent or wrote themselves.

## Take one down

Press **Take it down** on its page and write the reason. It leaves the app store of every organisation at once, and its files are deleted. Its maker is told, and so is everybody who has a copy, with your reason. **You cannot take
the copies away.** When a copy can do harm, write in the reason what to look for and what to change, and use your own ways to reach these companies.

## Answer a report

A report stands on the page of the project, with the organisation that wrote it. The maker never sees it. Decide first about the project, then answer in your own words. The person is told and reads the answer in
Studio.

## What stays

Each decision, each end and each answer stands in the [record](../cloud/audit-log.md) of the organisation that it is about, with who did it, as `admin.studio_given_decided`, `admin.studio_given_taken_down` and
`admin.studio_given_report_answered`.

Look at the settings again when somebody leaves: a person who checks is known by an address in a variable, and not by a role that an administrator takes away.
