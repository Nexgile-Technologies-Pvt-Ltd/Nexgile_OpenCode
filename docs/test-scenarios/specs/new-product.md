# Walk one: from an idea to a better product

The first of the three walks that decide whether the Specs plan is finished (#1865, #1954). It is a story and not a guide: it says what the
person wants and never names a button. Whoever walks it has the web app, this page and nothing else.

`apps/web/e2e/specs/specs-journey-new-product.e2e.ts` walks the same way with the scripted model, so that it stays true.

## The person

Rosa has a small shop on the web, Rain & Lamps: jackets, socks and lamps. Two people help her: Tim, who writes the texts, and Mara, who owns half of the shop, decides about
the money, and reads on her phone. None of them has seen Nexgile Code before. A friend built the shop; its code is in a repository, and
nobody of the three reads code.

## What Rosa has

- The recording of a talk with Mara, written down: `talk-about-baskets.vtt`.
- The repository of the shop.
- A key for an AI model, in a mail from her friend. She does not know what it is for.

What they said in the talk:

- Customers fill a basket on the phone in the train and find an empty one on the computer at home. They write angry mails about it.
- They agreed: a customer who signs in finds the same basket on every device.
- They agreed: when both devices hold the same pair of socks, the higher number counts.
- They did not agree what happens with a basket that nobody touched for months. Mara wants to think about it.
- They only spoke about a basket that two people share. Not now.

## The story

| # | What Rosa wants |
|---|---|
| 1 | She was invited and signs in for the first time. She wants a place for the shop where everything about this idea stays together. |
| 2 | She has the talk with Mara as a file. She wants the program to know what they said, so that she does not write it down again. |
| 3 | She wants to know what she and Mara really decided in it, and where each decision was said. The program cannot read it yet: something is missing first. |
| 4 | Her friend said that the program must see the code of the shop. She wants to give it that, and to see that it worked. |
| 5 | She wants the idea written down so that somebody can build it: baskets on every device. She cannot write such texts, and wants help. Half way through she has to leave, and closes the computer. |
| 6 | The next day she wants to go on where she stopped. |
| 7 | She reads what the agent wrote. One sentence is wrong: it says that the newer number counts. She wants it put right, and everything else to count from now on. |
| 8 | Tim joins. He may change the texts. He has a question about one line and wants an answer from Rosa. |
| 9 | Nobody decided what happens with old baskets. Rosa wants it to stay visible that this is open. |
| 10 | Mara has three minutes, on her phone. She wants one page that says what is planned, what it brings and what is still open. She only reads. |
| 11 | Mara agrees. Rosa wants it on record that the text is agreed, and by whom. |
| 12 | She wants to know how it will be built, in words that she understands, before anybody builds it. One part says too little: she says so before she agrees, and wants it written anew, not a second version beside the first. |
| 13 | She wants to see the pieces of work, and what must be true before each is finished. |
| 14 | She wants the first piece built, by the agent, today. She wants to see how far it is. |
| 15 | The first try fails. She wants to know why, and to try once more. |
| 16 | It is built. She wants to see it work with her own eyes before it goes to her customers, without reading code. |
| 17 | It is right. She lets it go into the shop. |
| 18 | She wants her customers to tell her, in the shop itself, when something is wrong. |
| 19 | A customer writes: "The basket is there, but the number of my socks is wrong". She wants to know what this belongs to and what others said about it. |
| 20 | She decides that this will be repaired, and wants somebody or something to do it. |
| 21 | It is repaired and in the shop. She wants the customer to know. |

One more file does not open: the photo of a paper note, damaged on its way. She wants to know which one it was and what it means for her.

## What is written down for each step

- The time it took, and the presses.
- **A wrong turn:** she opened something that did not bring her nearer, and had to come back.
- A word that she did not understand.
- A picture.

A step in which she was stuck, went the wrong way twice, or needed a guide is a finding. A finding is an issue with the label
`specs-screens-plan`, a priority and the developer whose task it belongs to.

## Good enough

| What is measured | Target |
|---|---|
| From the empty project to the first agreed requirement (steps 1 to 11, without the night) | under 20 minutes |
| From the empty project to the first pull request (steps 1 to 14), waiting for the run included | under 90 minutes |
| Wrong turns in the whole walk | 3 at most, none twice |

## The same way, otherwise

- Tim joins in the middle as somebody who may edit; Mara only reads.
- Rosa stops after step 5 and comes back the next day.
- At first there is no AI key, and no repository.
- One run fails, and one file cannot be read.
- The requirement and its approval once with the keyboard only, and once on a phone.

## How it went

Walked once by hand and nine times by somebody who saw neither the product nor the plan nor the walks before, on 28 and 29 December
2026. What one of them met was repaired before the next one began. The wrong turns, in order: 6, 6, 5, 4, 5, 6, 4, 11, **1**. By hand the
first requirement was agreed after 12 minutes and the first pull request was there after 29; the walkers read faster than a person
(3 min 19 s and 11 min 15 s in the last walk). The agents' containers were real, what the model says was written by a script.
[The record of every walk](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1954) stands in the issue.
