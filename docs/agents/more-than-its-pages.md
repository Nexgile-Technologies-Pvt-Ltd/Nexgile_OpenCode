# A file says more than its pages show

The agent for sales sends the offer that a colleague has given it. In Word it looks finished. The customer opens it, presses **Review**, and reads what stood there on Monday: "12 % discount, go down to 18 % if they ask". Or the price list has a hidden sheet
with what you pay for each part. Or below a slide stands what the speaker was not to say aloud.

Nobody has looked there: not the colleague, not the agent, and not whoever has read the mail before it went out. So the Runtime looks. **Before a file goes to somebody outside the company, a person hears what is in it and stands on none of its pages.**

No model is asked for it, and nothing leaves your network because of it. It holds in each area, from the first day, without a setting.

## What it finds

| In | What |
| --- | --- |
| Word | Changes that nobody has accepted or rejected, comments, hidden words |
| Excel | Hidden sheets, hidden rows and columns, comments and notes of cells |
| PowerPoint | Hidden slides, comments, the notes of the speaker |
| PDF | Comments and proposed changes that stand on top of the pages, and hidden words, such as a hidden field of a form with something in it |
| Files of old and other Office programs, such as `.doc`, `.xls` and `.odt` | The same, where the [service that opens them](files.md#files-of-old-office-programs) runs |
| Visio, draw.io | Hidden words, and comments in Visio |
| An archive, a PDF with files attached, an email as a file | The same in each file in it, with its name |

**What hides nothing is not named:** a hidden sheet that only holds the choices of a list, which everybody sees in the list anyway. When a price stands beside the choices, the sheet is named.

## Who is outside

| | |
| --- | --- |
| **An email address** | It is outside when its domain is not one of your people in this area, and not one of the mailbox that sends. Addresses of Gmail, Outlook.com and the like belong to one person each, and never to your company |
| **A telephone number** that gets something | Always. Nobody knows whose it is |
| **An answer** to somebody, where no field says to whom | Whoever stands in what the run has read decides. When nothing says who it is, it is somebody outside |
| **What everybody can see**, such as a post | Always |
| **A web page** in a [browser of an agent](computer.md) | Outside, unless its name belongs to this network or to the domain of your people |

A file that is put into a system, such as a folder or a ticket, stays inside: the system does not say who can open it there.

Drafts are looked at too. A draft in a mailbox is sent with one click, by somebody who believes that it was looked at.

## What a person sees

The [approval](approvals.md) names each file and what is in it: "7 changes that nobody has accepted: the old words and the new ones are both there", "A hidden sheet: “What we pay for it”", "Notes of the speaker on 12 slides, in “talk.pptx”". Operators decide
about it, as about everything that the [content checks](content-checks.md) ask. After a yes the file goes out exactly as it is.

**Say no when the customer should not read it,** and have a file without it sent. The Runtime does not take anything out of a file by itself: whether a change is accepted or rejected is a decision, and a file that somebody has signed would not be the same any more.
In Word it is **Review, Accept all changes**, and in all three programs **File, Info, Check for Issues, Inspect Document**. A file that [an agent or a workflow writes](written-files.md) has nothing of it, except what stands in its template. The check of the package
[names that](checks.md#goes_along).

## Change what follows

Each of the four has one of three rules:

| Word | What follows |
| --- | --- |
| `note` | The file goes out. The record says what was in it |
| `approval` | A person decides first. This holds without a setting |
| `refuse` | The file does not go out, and nobody is asked. The agent hears what is in the way, and that it can send a file without it |

```yaml
areas:
  sales:
    content:
      filesToOutside: { open_changes: refuse, comments: refuse, hidden: approval, speaker_notes: note }
```

| For | Where |
| --- | --- |
| The whole organization | Studio, **Content rules**, the part **Files for somebody outside**. It holds [once the version is released](content-rules.md) |
| One area | The [settings](area-settings.md) of the area in the Console (`content`), or the [settings file](runtime.md) |

Of two rules the stricter holds. So only the settings file of the installation can write `note`, and only where no rule of the organization says more. Everybody with a role in the area sees on its first page in the Console what holds.

An area whose work is to send such files, such as one that negotiates contracts with changes that both sides can see, writes `open_changes: note` there.

## What is kept

The approval keeps the names of the sheets, for as long as the case is kept. In the [record](record.md) the event `content.checked` says which of it was in a file, how many, in which field of the action and what followed, and no name: a sheet can be called after
a person. What somebody saw before their yes is kept with the yes, as always.

## What it does not find

- **What stands on the page and should not,** such as a wrong price. For account numbers, names and your own words there are the [content checks](content-checks.md): they read the text of a file too.
- **The properties of a file:** who has written it, for which company, and how long it took. And where a photo was taken, which the photo itself can say.
- **A black bar over words in a PDF.** The words are still below it, and the page shows a bar. Nor is the text below a scan compared with the scan.
- **A file with a password, one that is damaged, and one of an old or another Office program** where that service does not run. Nobody can look into it. Where the content checks hold something back, [a person decides about it](files.md#files-that-go-to-a-system-and-that-come-from-one).
- **A file that already lies in another system** and is opened to somebody there. The Runtime has never had its bytes.
- **A chat where only the program knows who is in it,** unless the action answers somebody there.
- **What a person sends,** from their own mailbox or on their own way.

## Where it is in the code

| Part | Where |
| --- | --- |
| What stands beside the pages | `packages/agent-runtime/src/documents/whole/beside.ts`, from what the readers of `packages/file-readers` have noticed |
| The look before a file leaves | `packages/agent-runtime/src/gateway/in-files.ts`, asked by the [gateway](gateway.md), and by `src/computers/desk.ts` for a page |
| Who is outside | `packages/agent-runtime/src/gateway/recipients.ts` |
| The rule and its words | `packages/agent-spec/src/content-rules/words.ts` (`FILE_EXTRAS`, `FILE_EXTRA_RULES`) |
| The pages | `apps/agent-console/src/inbox/pages/Reasons.tsx`, `apps/agent-console/src/pages/ContentRules.tsx`, `apps/web/src/studio/content-rules/Others.tsx` |
