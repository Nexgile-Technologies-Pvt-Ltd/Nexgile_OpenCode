# Walk two: a system that others built

The second of the three walks that decide whether the Specs plan is finished (#1865, #1955). It is a story and not a guide: it says what the
person wants and never names a button. Whoever walks it has the web app, this page and nothing else.

`apps/web/e2e/specs/specs-journey-existing-system.e2e.ts` walks the same way with the scripted model and a small system, so that it stays true.

## The person

Olivia works for an insurer that has just taken over the administration system of another one. The people who built it are gone. Eddie, a
colleague, helps with the texts. In ten days an auditor comes, who may see one part of it and nothing else. Neither of them has seen Nexgile
Code before.

## What Olivia has

- The repository of the system: nightly programs for the mainframe, and a website for customers.
- The handbook of the old company from 2009, as a PDF.
- The transcript of a meeting of yesterday, `reminders-meeting.vtt`.

What they said in the meeting:

- They agreed: the first reminder about an unpaid premium goes out after 21 days, not after 14.
- They only spoke about a reminder by text message. Not now.
- Eddie looks at how the letter reads.

## The story

| # | What Olivia wants |
|---|---|
| 1 | A place for this system, with its code in it. |
| 2 | To know how big it is and what it does, in plain words. She may spend 20 dollars, and wants to know what it costs before she pays. |
| 3 | To see the system as a picture, and to open one part of it. |
| 4 | To know where the handbook and the code say different things. She decides one of them, with a reason. |
| 5 | To know how far the written rules can be trusted. She knows insurance, so she reads some of them beside their code. |
| 6 | To get the decision of the meeting to the place where the rule is written, and to be able to say who said it and when. |
| 7 | To have the change made in the code, and to see that somebody checked it. |
| 8 | Somebody changed the code without telling anyone. She wants to find out, and to decide whether the text or the code is right. |
| 9 | Everything that belongs to the one rule in one file for the auditor: who said it, where it is written, the code, the test. |
| 10 | The rules of the whole system as a file that she can give away. |

## Beside the way

- The auditor is a guest who sees one part only.
- Two teams each have their own part, with different rights.
- Some documents are in German, some in English.
- The repository has no tests.
- The access to the repository ends in the middle.
- One of the documents tells an AI what to do. Nothing of it happens.

## What is written down for each step

The same as in [walk one](new-product.md#what-is-written-down-for-each-step), and in addition:

- Ten questions about the system, asked in the product and compared with the code. Nine answers have to be right, each with its source.
- Thirty statements of the product about the system. None of them may be wrong and look sure.
- With a real system of thousands of files: the time until each place of the menu, the map, and the connections of the largest feature
  are there, measured three times. Each has to be under 1.5 seconds.
