# "The receipt is attached", and it is not

"My lamp came broken. I have attached a photo." Nothing is attached: somebody has forgotten it, or a mail program has left out what was too large. A colleague sees that at once. For a model the sentence is a fact, so it writes "Thank you for the photo, the damage is clear to see", and sends a new lamp.

So a program holds the letter against what came with it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent knows it from the beginning.** When it gets such a letter, or reads one on its way, it is told that the letter says something is attached and that nothing came. It is not to write as if it had seen it and not to decide anything that rests on it, and where it needs it, it asks for it. What it is told repeats no word of the letter.
2. **When it writes as if it had the file, it hears that first.** "Thank you for the photo", "on your receipt I see", "we have checked the documents": nothing has gone out, and the agent can write the letter anew. In the record it is the refusal `not_attached`.
3. **When it sends the same again, a person reads the letter first**, also where the package asks nobody. The notice **The text reads as if the file were here** stands above the buttons. They say yes, change the text, or say no and write that the file is missing.
4. **Where a person is asked anyway**, for a refund for example, the notice **Something was to be attached, and it is not here** stands above the buttons with the sentence from the letter. It stands on a card in Slack, Teams or an email too.

**An agent that only writes, and a step of the workflow that sends it:** the agent hears it about its answer. When it gives the same answer again, a person is asked before the step sends it.

**In a conversation** it is the same: somebody writes "see the photo" and has sent none, and the agent asks for it. The person does not see "thank you for the photo" while it is written. When the agent gives the same answer again, the person gets it, like every answer: nobody stands in between there.

An internal note of the agent asks no person. The agent hears it there too.

## What the notice says

| What came | What the agent and the person read |
| --- | --- |
| The system says that the letter has no file: an empty list, `attachment_count: 0`, `has_attachments: false` | No file came with this letter. Ask for it |
| The system says nothing of files | No file came here with this letter. The system that it came from can have one, so look there first |
| The letter has only an address: a folder in somebody's cloud, a page to fetch a large file from | Only the address of a file stands in the letter, and nobody here has opened it. Ask for the file itself |

The Runtime opens no such address. Whoever reads the letter can look at it, and decide whether they trust it.

## When nobody hears anything

- **A file came**, whatever it is: with the letter, with a later one of the same case, as an answer to a question, in a folder that the run began with, or with an earlier message of the same conversation. Whether it is the right one, only somebody who opens it can say. What is in it that nobody can read, such as a file with a password, [says so itself](locked-files.md).
- **We have answered since** in the same ticket.
- **We have written the letter ourselves:** "I have attached the form."
- **What a letter quotes** of an earlier one. That file came with the earlier one.
- **It says that it comes later:** "I will send you the receipt tomorrow." "I have not attached it yet."

## What counts as such a sentence

"I have attached", "see attached", "please find enclosed", "the receipt is attached", "anbei das Foto", "im Anhang finden Sie", "vous trouverez ci-joint", "adjunto la factura", "in allegato", "in de bijlage", "segue em anexo", "w załączniku". In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

In a text of an agent: thanks for a photo, a receipt, a file or "what you have attached", and sentences that say what it shows or that it was checked. When the letter speaks of a photo, "thank you for your order" and "I have looked at invoice INV-3" mean something else, and stay.

## What it does not see

- A letter with one photo that speaks of a photo and a receipt. Something came, and a program cannot tell which one it is.
- "My receipt says 40 euros", without a word that it is attached.
- An amount that the agent takes from the letter and calls it the amount of the receipt. The sentence is found when it says that it stands on the receipt.
- A picture that stands in the middle of a mail and that the connection leaves out. Whoever writes a connection of their own gives the files of a letter in a field that is called like one: `attachments`, `files`, `images`, `has_attachments`.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a letter, and not what stands in it. Who may not read the values of a request, such as an auditor, does not read the sentence either.

The other direction, an agent that writes "please find the label attached" and has attached nothing, is a part of [letters that are not finished](unfinished-letters.md).

## For developers

- `saysAttached(letter)` and `saysSeen(text, kinds)` of `@nexgile/agent-spec/not-attached` find the sentences. The words of each language stand in `packages/agent-spec/src/not-attached/words.ts`; a new one comes with one sentence that is found and one that is not.
- `packages/agent-runtime/src/not-attached/letters.ts` holds a letter against the fields beside it. A new name of a field for files belongs into `FILES` there.
- `LettersWithoutFile` in `packages/agent-runtime/src/not-attached` is asked by the gateway and by the step of an agent. What the letter says stands in `notAttached` of the request, and what the text of the agent says in `unfinished` with the kind `not_attached`.
