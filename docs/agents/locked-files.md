# Files that need a password

A bank sends the statement as a PDF that opens only with a password, and the password comes in a second email. A tax adviser uses the same one for years. A doctor says it on the telephone. An agent that gets such a file can read nothing in it, and a run that was to work with it stands still or goes on without it.

Here somebody who knows the password types it in once, an administrator writes down the ones that stay the same, or the agent takes it out of the email in which it has read it. From then on everybody in the case reads the open file. The file itself stays as it came: whoever saves it, and every system that it goes to, gets it with its lock.

Nothing has to be changed in a package. It works in every area with the switch `files` or `knowledge`.

## Which files

| File | Opens |
| --- | --- |
| PDF | Yes, also with the password of the owner. One that is only protected against printing or changes needs none, and is read at once |
| Excel, Word and PowerPoint (`.xlsx`, `.docx`, `.pptx` and their kinds with macros or as templates) | Yes |
| ZIP | Yes, with the old and with the new encryption. Several files in it can have several passwords: each one opens what it fits, and the page asks for the next. A PDF or a Word file with a password inside an archive opens in the same way |
| Excel, Word and PowerPoint from before 2007 (`.xls`, `.doc`, `.ppt`) | No. The page says so: open it on a computer, save it without its password, and hand that one in |
| A file that a service of a company protects ("rights management") | No, and no password does. Nobody is asked for one. Ask the sender for a copy without this protection |
| OpenDocument, 7z and RAR | No |

## Type it in

Whoever may see the file and works on the case has a field for the password beside it, in the Console:

- **When a run is started** or a message in a chat is written: under the file, as soon as it is here.
- **On the page of a run**, under **Files**.
- **Beside the question**, when a run has asked for it ([below](#when-a-run-waits-for-it)).

A wrong password is said beside the field. After five wrong ones nobody tries another for 15 minutes, neither a person nor a program. The record of the run says who has opened the file, and when.

## Write down one that stays the same

On the page **Secrets**, make a new secret and choose **Password: files that need it are opened with it**. It is kept [like every named secret](named-secrets.md): encrypted, with an owner and a day on which it has to be renewed, and nobody can read it again. Each locked file that comes into the area is tried with it as soon as it is here, so nobody has to do anything.

An area can have several, and up to 50 are tried with a file. When the bank changes its password, renew the secret. For as long as you say, the old one opens files too.

In the settings file:

```yaml
areas:
  finance:
    features: [files, settings, connections]
    secrets:
      bank-statements:
        title: Password of the bank statements
        owner: administrator
        purposes: [files]
    filePasswords: { ask: finance-lead, hours: 24 }
```

No connection can use such a secret, and it is never a [key for steps](protect.md). The page Secrets needs the switch `connections`.

## When a run waits for it

On the page **Files**, under **Files that need a password**, an administrator says who is asked when none of the passwords fits, and for how many hours. Without that nobody is asked, and the run goes on without the file.

The run asks once for each file, when a step or an agent needs it. The question stands under **Waits for you** and goes out as an email or into the chat like every other. It is answered on its page in the Console and nowhere else, because a password does not belong into an email or a chat. As soon as the file is open, whoever has opened it, the question is over and the run goes on.

- After half of the time the administrators are asked too.
- Whoever does not have the password says so, and the work goes on without the file. The agent hears that, and does not guess what stands in it.
- In a conversation nobody is asked by a question: the person who has sent the file is there. They type it in beside the file, or the agent asks them.

## An agent that has read the password

An agent hears that a file needs a password, and how it can open it: with the tool `open-file` and the password that it has read, such as in the second email. It gets this tool when one of its tools [brings files](files.md#files-that-an-agent-opens), and when a file of its input needs a password.

- It opens files of its own case and no other.
- It is told never to guess. After three wrong ones it may not try another, so that people still can.
- When it has read no password, it opens the file once more without one. Where the area has said who is asked, somebody is asked then, and the agent waits.
- The record says `has read the password of a file`, with the step.

When the area asks somebody, a file in the **input** of an agent is asked for before the agent begins. So where your agents find the password themselves, leave **Who is asked** at **Nobody**, or let a tool bring the file.

## What becomes of the password

**One that is typed in, or sent by a program, is used once and written down nowhere:** not in the record, not in the log, not in an answer, not in the database, and no model ever gets it. The program that opens the file gets it over its standard input, where no other program of the machine can read it.

**One that is written down for the area** is kept like every secret, and never leaves the Runtime.

**One that an agent has read** stands in the email or the message in which it came, and in the work of the agent that has used it. Both stay with the other texts of the case and are [deleted with them](record.md#delete-the-personal-data-of-one-case). Where the agent has used it, the record says only that it has, and the log says nothing. The model of the agent has read it in the message. When your [content rules](content-checks.md) hide secrets, the model gets a sign in place of it, and the tool gets the true one.

**The open file** lies beside the one that came, encrypted with the same key, and is deleted together with it. A program for viruses looks into it before anybody gets it, because it could not do so before. Its [class](classes-of-information.md) is read again from what stands in it. Whoever may see the file sees its pages.

**What goes out is the file with its lock.** When an agent sends it on, a step places it in a system or somebody saves it, they get what came, byte by byte. Only programs that work with it in the Runtime, such as the [workbench](workbench.md) of an agent, get the open one.

## For programs

```sh
curl -X POST -H "Authorization: Bearer $NEXGILE_KEY" -H 'content-type: application/json' \
  -d '{ "password": "…" }' https://agents.example.com/api/v1/areas/finance/files/$FILE/open
```

An [access key](runtime.md#access-keys) opens the files that it has handed in, until a run begins with them. People open those that they may see, for as long as they work on the case. The answer is the file as `GET …/files/{file}` gives it. Its `lock` says `closed`, `partly` (an archive in which a file has another password still) or `open`, and `how` it was opened: `own`, `typed` or `read`.

| `error.reason` | Status | What to do |
| --- | --- | --- |
| `password_wrong` | 422 | Try another one |
| `password_rests` | 429 | Five were wrong. `Retry-After` says when the next one is tried |
| `file_open` | 409 | It needs no password |
| `file_rights`, `file_other_way` | 422 | No password opens it here |
| `file_elsewhere` | 422 | It [stays in another system](files.md#a-link-to-a-larger-file), and is not opened there. Hand it in as a file |
| `file_damaged`, `file_too_much` | 422 | Ask for the file again, or open it on a computer and hand in the open one |
| `file_refused` | 422 | The password is right, and something in the file looks like a virus |
| `not_looked_at` | 503 | The password is right, and the program that looks for viruses does not answer. Try again |

## What this does not do

- It does not open a file that is attached to a saved email (`.eml`, `.msg`), one that a person gives with an answer to a question, and one that stays in another system.
- A document of a [knowledge base](knowledge.md) that came before its password was written down stays closed. Add it again. Nobody types a password in there: write it down first.
- [How much room the files take](files.md#how-much-room-they-take) counts the file as it came, and not the open one beside it.
- It never sends a file with a password of its own. To encrypt what goes out, use [a step that protects](protect.md).
