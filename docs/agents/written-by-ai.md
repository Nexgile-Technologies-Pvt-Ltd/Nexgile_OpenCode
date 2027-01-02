# A program can see that an agent wrote it

A letter that an agent wrote looks like every other letter. Since 2 August 2026, [Article 50(2) of the EU AI Act](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50) asks that texts and pictures of an AI are marked so that *a program* can see it. The Runtime does it by itself: nobody has to switch it on, and nobody who reads the file sees a word more.

This page says where the mark stands, when there is one, and how somebody finds out whether a file that they have came from one of your agents.

> Read against the [guidelines of the Commission](https://digital-strategy.ec.europa.eu/en/policies/guidelines-ai-transparency-obligations) of 20 July 2026 on Article 50. Whether your use falls under it is for your lawyers to say. People who talk with an agent must be told too (Article 50(1)): write that in its [first message](conversations.md). When an agent says that it is a human being, [it hears it](unfinished-letters.md#who-has-written-it).

## Where it stands

| What an agent writes | Where the mark is |
| --- | --- |
| A file of Word, Excel or PowerPoint | In its properties: File, Info, Properties, Advanced. These programs keep it when somebody changes the file and saves it |
| A PDF | In its metadata (XMP) |
| A page of HTML | In `<meta>` of its head |
| A [picture](pictures.md#it-says-that-a-model-made-it) | In its metadata (XMP) |
| An email over Gmail or Microsoft 365 | In its head: `AI-Disclosure: mode=ai-originated`. Microsoft takes only names that begin with `x-`, so it is `x-ai-disclosure` there |
| An answer in Microsoft Teams | The label "AI generated" of Teams itself |
| The Word file or PDF of a document of [Specs](../specs/word-and-pdf.md) | As in every Word file and PDF |

A file says three things:

| Name | Value |
| --- | --- |
| `DigitalSourceType` | A term of the [IPTC](https://cv.iptc.org/newscodes/digitalsourcetype/), which programs for pictures, news and search know: `trainedAlgorithmicMedia` when a model wrote what stands in it, `compositeSynthetic` when its words stand among others, such as those of a template |
| `AISystemUsed` | `Nexgile Agent Runtime`, or `Nexgile Specs` |
| `AgentFile` | `nexgile-file:` and a number, by which [the Runtime finds the file again](#did-one-of-our-agents-write-this). In a PDF it is the `DocumentID`. It says nothing about the case or a person |

A page of HTML has `ai-disclosure` as well, with `ai-generated` or `mixed`, as a [group of the W3C](https://lists.w3.org/Archives/Public/public-webai/2026Feb/0006.html) proposes it. The name of the line in an email is that of a [draft of the IETF](https://www.ietf.org/ietf-ftp/internet-drafts/draft-abaris-aicdh-01.xml). Both can still change.

## When there is one

**When a text that a model wrote stands in it, and is longer than a line.**

- **An agent writes the file itself**: all of it is its own, or its words stand in a template.
- **A workflow writes the file**, and a value of it comes from an agent. The Runtime follows the value through the steps between them, such as one that puts data together, calculates or hides something, and into a workflow that another one calls.
- **An email**: an agent sends it, or a step does with a text that came from an agent.

**No mark for a name, a number or a word of a list.** "EUR 40.00" that an agent found in an invoice is read and not written. The guidelines leave such short pieces out, and so a list of invoices that an agent has read has no mark.

**Who changes a word does not take the mark away.** A person corrects the letter in Word, and the other words are still those of the agent.

## What cannot have one

- **A plain text, Markdown, CSV, JSON and XML** have no place for it. A word more would break the programs that read them. The [record](record.md) still knows who wrote each of them, and the page **Files** finds them by their content.
- **A text that somebody copies** into another file leaves the mark behind.
- **A text in another system**, such as a ticket or a record of a customer: there is no common place for it. Give the action a field of your own for it if your system has one.
- **A PDF that is locked, or that the Runtime cannot read**, is written as it is.
- **A document of Specs in a copied project** begins without what was known about its authors. And an agent whose every suggestion was refused counts as if one had been taken.

A mark can be taken out by whoever wants to. It helps people who are honest. What proves it to you is the next section.

## Did one of our agents write this?

A customer sends a letter back: "Did a machine write this?" On the page **Files** of the Console, operators and auditors press **Choose the file** and read the answer. The file stays on the computer: the page works out a number from its content (SHA-256), and only this number leaves it.

| What the page says | What it means |
| --- | --- |
| Yes. One of our agents wrote this file | The list shows it, with the case, the day and the agent. "Exactly the file": not one sign is different |
| This began as a file that one of our agents or workflows wrote | Somebody has changed it since, or saved it with another program. The number in it still leads to what was written here, with every version. **Compare the two before you say whose words they are:** whoever puts another text into the file keeps the number |
| Yes. A workflow wrote this file, and words of an agent stand in it | A letter from a template, for example |
| No. This file came from outside | Somebody handed it in, or a system sent it |
| The file is in another area | The page looks through all areas that you may see, and leads there |
| The file says that one of our agents or workflows wrote it. None of your areas has it | It was deleted here, it is in an area that you do not see, or another company wrote it with the same program |
| The file says that an AI wrote words in it | The mark is there, and no number of ours |
| Nobody can say it | No mark, and no area has it. That proves nothing: see [what cannot have one](#what-cannot-have-one) |

Over the API, `GET /api/v1/areas/<area>/files` takes `sha256=<number>` and `mark=nexgile-file:<number>`, and each file of the list has `aiWords`: `all`, `part`, or `null`.

```sh
curl -H "Authorization: Bearer $KEY" "https://agents.example.com/api/v1/areas/finance/files?sha256=$(sha256sum letter.docx | cut -d' ' -f1)"
```

## Look for the mark yourself

```sh
unzip -p letter.docx docProps/custom.xml   # Word, Excel, PowerPoint
pdfinfo -meta letter.pdf                   # PDF
exiftool -DigitalSourceType picture.png    # a picture
```
