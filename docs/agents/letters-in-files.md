# "Please see the attached letter"

Many people write one line in the mail and the rest in a letter that they attach. A lawyer does, an older customer with a scanner does, and so does whoever passes on what came by post. "It has burnt my daughter's hand", "please delete all my data" and "if we do not hear from you by 12 January" then stand in a PDF.

So what programs look for in the mails that come in, they look for in an attached letter too, as soon as an agent reads the file:

- [that somebody was hurt, or can be](danger-in-a-letter.md),
- [that somebody has died](somebody-has-died.md),
- [that a person is to answer, and no machine](for-a-person.md),
- [what somebody asks about their own data](requests-of-people.md#what-stands-in-the-middle-of-a-letter),
- [by which day they want an answer or their money](promises.md#what-a-letter-wants-by-a-day).

No model is asked, so it costs nothing. It is always on, and nobody has to switch it on for an area.

## What people see

- **The pages are the same ones:** **Danger in letters**, **Requests of people**, and **Promises and deadlines**. Below the sentence stands "It stands in the attached file letter.pdf", and the name leads to the file in its run, with its pages.
- **Whoever decides** reads above the buttons that it stands in a letter that came as a file, with the file below it. **Look at the pages** shows it right there. When two notices speak of the same letter, the file stands in the first one. On a card in Slack, Teams or an email stands that it is in an attached letter.
- **Who sees the name of the file:** whoever may read the sentence, because a name such as "Letter of Kay Lamont" says something too. For everybody else it says only "It stands in an attached file."
- **The agent hears it too**, before it reads on: that people take care of it, and until when somebody wants something.

## What is a letter

Most files are none. A contract, a price list, a manual and a table have sentences like these too ("If you do not pay within 14 days, …", "can cause burns"), and they set nobody a day. So a file is looked at only when somebody writes to somebody in it:

- **It greets somebody or says goodbye,** and it is short. A longer text has to do both, and a text of more than 40,000 characters is no letter.
- **What kind of file:** PDF, Word, a text, an email that was saved as a file, and a picture or scan whose words were [recognised](files.md#scans-and-photos).
- **Several letters in one file are looked at one by one:** the files in an archive, the files in a mail that came as a file, and the letters that lie behind each other in one scan. Of the letters of one file, the first 50.
- **Lines that the paper has broken belong together,** and so does a sentence that goes on behind the end of a page.

## Whose letter, and of which day

- **Who has written it:** the name below the last greeting, or the sender of the mail in the file. When a colleague passes on the letter of a customer, or a scanner sends it, it is the customer's letter and not that of the colleague.
- **"Within two weeks" counts from the day in the head of the letter,** because that is what the writer means. Without one it counts from the day on which the file came.
- **The same thing in the mail and in its letter is one thing.** So is the same letter that comes once more.
- **Our own letter that somebody sends back** ("your letter of 2 January") asks nothing of us and sets us no day. When it says that somebody was hurt, that counts all the same, because nobody knows who has read it here.

## Not looked at

- **Files that no agent reads.** Nobody here has looked into them, and a page that lists them says nothing about it. The mail beside them is looked at as always.
- **What an agent or a workflow has written,** files in a folder of a system, such as a template in SharePoint, and the documents of a [knowledge base](knowledge-bases.md).
- **Days in a file that a colleague gives an agent in a conversation.** They have it before them, and it may be a letter that goes out.
- **Runs that are [tests](tests.md),** and files that [nobody could open](locked-files.md), or whose words could not be recognised.
- **Handwriting that was read wrong.** What is found depends on what was recognised.

It is as narrow as it is for mails, in the same eight languages: it can miss a sentence. It is a net below your people, and no replacement for somebody who reads letters.

## For programs

The answers of `/danger-reports`, `/person-asks` and `/promises` have `file` with the `id` and the `name` of the file, or null when it stood in the mail itself. `name` is null when whoever asks may not read what stands there, or when the file was deleted. In `danger` and `wanted` of an [approval](approvals.md), and in `wanted` of a question, `file` is the id alone.
