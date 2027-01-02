# A part of the company goes to somebody else

A department with its people goes to a buyer on the first of the month, or becomes a company of its own. Its agents shall work there on the same day, and nothing of the others may go along: no case, no name, no key. This page says how to make a Runtime with only its areas out of yours, what is in it then, and what both sides do on the day.

- [In which order](#in-which-order)
- [What goes along, and what does not](#what-goes-along-and-what-does-not)
- [At the buyer](#at-the-buyer)
- [At the seller](#at-the-seller)
- [In Studio](#in-studio)
- [What nobody can do for you](#what-nobody-can-do-for-you)

It works for whole [areas](runtime.md). When the department shares an area with others, give it one of its own weeks before: new cases begin there, and the old ones end where they are.

## In which order

You do this on your side, with your people. **The buyer gets the copy after the last step, and not before.** Try it once some weeks before with a copy that you delete again: the first time shows which connections and which roles the buyer needs.

1. **End what is open** in the area that goes, on the day. Every open case ends in the copy as `canceled`, because two Runtimes must not go on with the same one. What cannot wait for the day begins anew at the buyer.
2. **Copy the database and the object store,** give the copy its own settings, and **[set it apart](copies.md#a-copy-to-try-something)** with `recovery apart`. Every key, every account, every bot and every access key goes out of it.
3. **Start the copy once** with all areas. The open cases end. Then stop it.
4. **Take the other areas out of its settings file** and start it again, which [closes them](close-an-area.md#close-an-area). Stop it once more.
5. **Delete each of them for good:**

   ```sh
   nexgile-agent-runtime areas delete sales --sure --by "Otto from IT"
   ```

   With it go its records, files, conversations and knowledge, and [the people whom no other area names](close-an-area.md#delete-all-of-it-at-once). Look at the settings of the copy before you press Enter: the command works on the Runtime that they name, and yours needs its areas.
6. **Give it a key that you do not have on your side.** Write a new one in front of yours under `encryptionKeys`, and encrypt everything with it. [How that goes](change-secrets.md#the-encryption-key):

   ```sh
   nexgile-agent-runtime keys renew
   ```

7. **Take out what belongs to no area.** Without `--sure` the command only says what there is:

   ```sh
   nexgile-agent-runtime recovery hand-over
   nexgile-agent-runtime recovery hand-over --sure --by "Otto from IT"
   ```

   ```
   It goes along: "service", with 61 people who stand here with their name.
   It belongs to no area: 2 designs of emails, 9 changes of the rules of the organization, 3 decisions about Studio and its keys.
   Looking for a quarter of a minute whether a Runtime works here …
   Deleted: 2 designs of emails, 9 changes of the rules of the organization, 3 decisions about Studio and its keys, and 1 person whom none of these areas names. The record of each area has it.
   ```

   It needs the login of the owner of the tables, as `areas delete` does ([how to hand it over](close-an-area.md#delete-all-of-it-at-once)). The record of each area gets the entry `area.handed_over`.
8. **Make a new copy of this database with `pg_dump`,** and hand over that file, the objects and the settings without your keys. Do not hand over the files of the database itself or its older backups: a database service keeps what was deleted for some days or weeks.

| The command says | What to do |
| --- | --- |
| "is not a copy that was set apart" | You are at your own Runtime, or step 2 is missing. Look which database the settings name |
| "The settings do not name …, and the rows are still there" | Step 4 and 5 for these areas |
| "is a key of the first Runtime" | Step 6 |
| "A Runtime works with this database at this moment" | Stop the copy |
| "This is not the login of the owner of the tables" | Use the one of `database.ownerUrl`, in a cluster that of the Secret `agents-owner` |

## What goes along, and what does not

| | |
| --- | --- |
| The cases of the area with their whole record, its conversations, files, memories and knowledge bases | Go along |
| Its packages and releases, its tests, its settings in the Console, who has which role in it | Go along |
| The people who have a role in the area, and **everybody who has ever done something in it**, with their name and email address | Go along. The record would not say any more who has approved a case |
| What the record of the area says about the time before: who changed a role, a stop or a limit, with the reason, also when it came from the head office, and when rules of the organisation changed | Goes along. Nobody can take a line out of a record |
| The id of each area that was deleted, such as `sales` | Goes in step 7 |
| The address of your Runtime | Goes along: the record says from which one this was copied |
| Keys, accounts, access keys, bots, sessions, the connection with Studio | [Gone](copies.md#what-the-copy-keeps-and-what-it-gives-up) since step 2 |
| Designs of emails with your logo, the rules of your organisation with their lists of words, the keys that people trusted on the page **Studio** | Gone since step 7 |
| The [signed lists of the record](record.md) of before | Go along, and only your key can check them. The command of step 7 says it when there are some. Keep that key. The buyer writes `{ id: <its name>, lost: true }` into the settings |
| The log of your programs, your [copies of the record](record.md#export-it), your telemetry | Stay with you. They are not in the database |

To be sure, search the file of `pg_dump` for words that only the others use, such as the names of their customers:

```sh
pg_restore --file - agents-for-the-buyer.dump | grep --count --ignore-case "wintergarten"
```

Such a search finds texts, and not what stands in the database as bytes, such as the files of the designs and the rules that step 7 deletes. In the object store look at the names: each folder is one area and has its id. Only areas that go along may be there, beside `installation`, `_engine` and `_console`.

## At the buyer

1. **Read the database back** and start the Runtime with [settings of its own](runtime.md): the address, the database, the object store, the new key, and the line with `lost: true` for the key of before, if there is one. Moved to another address since it was set apart, it needs [`recovery moved`](copies.md#the-runtime-has-another-address-now).
2. **Change the key once more** when somebody at the seller has seen it: [the encryption key](change-secrets.md#the-encryption-key).
3. **The sign-in service is another one,** and everybody has another email address. Give the Runtime the list of both addresses, and name the service of the seller under `formerly`: [another sign-in service](change-sign-in.md#everybody-has-another-email-address). Then everybody is the person they were, with their roles and what they have done. Emails go only to people who have signed in here.
4. **Trust the releases.** They were signed with the key of the seller. Name its public key under [`releases.keys`](releases.md) for the first days, [sign the same files again](releases.md#sign-the-same-files-again) with a key of your own, and take the other one out.
5. **Bring rules of your own.** Those of the seller are gone, so each area works with [its own checks](content-checks.md) until the [rules of your organisation](content-rules.md) come.
6. **Connect the systems.** Give each [connection](connections.md) its address and its key, test it, and lift its stop. Then lift the stop over the whole Runtime: `stops list` names it.

## At the seller

[Close the area](close-an-area.md#close-an-area) as soon as the buyer works with it, so that nobody works in both. Do not delete it at once: ask your lawyers who has to keep these records, and for how long. Often the seller has to keep those of the time before. What has an end goes at that end by itself, and [`recordDays`](record.md#how-long-it-stays) says when.

Take the keys back that the area had at business systems, and delete the copy that you have tried with.

## In Studio

One organisation cannot be cut in two, and need not be: what the department has built goes as files.

| What | How |
| --- | --- |
| A project of agents | [**Save as a file**](package-as-file.md), and **A file** under **Begin with** at the buyer. In the file is only the newest version, without comments, older versions or people |
| A project of Specs | [**Export** into a repository](../specs/repository.md#export) of its own, or the same files as a download, and the import there |
| Skills, judges, decision tables | Put each into the project that needs it |

Read a file before you hand it over, as the buyer will: an example or a note can name a customer of the others. Then take the people of the department out of the organisation, and press **Remove** at a Runtime that nobody has any more.

## What nobody can do for you

- **A text can speak of something else.** An answer of an agent in the area that goes can name a customer of another one, when somebody has asked about them. The Runtime knows to which area a case belongs, and not what its words are about. [Look for words](#what-goes-along-and-what-does-not) before you hand over.
- **Personal data needs a reason to go along.** The names of your own people who have once approved something in this area are in its record, and its cases name customers. Ask whoever looks after data protection on your side before the copy leaves.
- **The area does not move into a Runtime that the buyer has already.** Both work beside each other, each at its own address, and [Studio](connect-studio.md) can be connected with both. New cases can begin in the other one as soon as the same [releases](releases.md) are installed there, and the old ones end where they are.
- **What has left the Runtime is elsewhere:** [an index, a graph, memories in a service, bots](close-an-area.md#what-lies-in-other-systems). The copy has forgotten them, and the buyer makes its own.
