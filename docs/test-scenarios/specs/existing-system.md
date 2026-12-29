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

## How the last walks went

December 2026, with a made-up insurance system of 1,165 lines (COBOL, Java, assembler, JCL), a handbook of 2009 and a real model. Each
walker had never seen the product. What one of them met was repaired before the next one began; the
[issue](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1955) has every finding.

| Walk | Presses, minutes | Reached without a guide | Findings |
|---|---|---|---|
| First | 265, 83 | 5 of 9 aims, 4 partly | 35 |
| Second | 294, 55 | 7 of 9, 2 partly | 43 |
| Third | 319, 86 | 7 of 9, 2 partly | 20 |
| Fourth, a shorter story | 105, 21 | 2 of 4 aims, 1 partly, 1 not | 13 |
| Fifth, the aims that the fourth had not reached | 51, 13 | 4 of 4 | 11 |

The best check of the rules costs little: compare them with the code yourself. The fifth walker found one rule of fifteen that was wrong and
looked sure; the readers were told what to look for ([what is easily told wrong](../../specs/rule-verdicts.md#what-the-reader-gets-and-what-it-answers)),
the same system was read again from the beginning, and none of its 86 rules was wrong.

The speed was measured with Magda (Apache-2.0; 3,201 files, 301 documents in Knowledge, 35 documents that a real model wrote from its code),
21 places three times each: the slowest was a feature with 23 rules, 1.35 seconds. In a browser that had never opened the application, the
first three openings of such a page took 1.5 to 1.9 seconds, because its programs are loaded and prepared then. Measure from the fourth on, or
say which one you mean.
