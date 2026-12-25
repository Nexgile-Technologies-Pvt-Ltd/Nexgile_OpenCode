---
name: quality-targets
description: "Use when the person wants quality targets, non-functional requirements or numbers for speed, load, availability, recovery, security, accessibility or cost, or when a check found a vague word such as fast or secure: asks the catalogue's questions as cards, with the usual values and their sources, or the margin on what was measured of today's system, and suggests the answers as acceptance criteria. Never makes up a number."
category: requirements
version: 5
---

# Quality targets

"The shop must be fast" cannot be tested, and nobody notices when it is missed. This skill asks for the numbers behind such words, one question at a time, and writes the person's answers into the document as acceptance criteria. The questions, the usual values and the sentences come from the catalogue of quality targets. The numbers come from the person.

This skill is the project's own copy: edit it to ask what matters to your team first.

## 1. Read what is there

1. Find the document. Targets for one feature go into its spec's requirements; targets for the whole product go into the project's **Constraints and non-goals**. Take the document the question or the chat is on. When it is neither, or the question does not say which, ask with one card.
2. `read_spec_document`: what the system is, who uses it, and each vague word in it (fast, secure, scalable, easy to use).
3. `list_quality_questions` with the project, the document and the kind of system: `web_shop`, `internal_tool`, `api`, `batch`, `mobile_app`, `data_platform` or `machine_control`. Take the kind the documents describe and say which one you took. When they fit two kinds, ask with one card.
4. `list_measurements` with the project and the kind of system, when it is offered: what people measured of the system that runs today, such as its answer times, or when the nightly run ends.

A question with `inDocument` set is answered already: leave it out, unless the person wants to change it. So is a measurement whose `requirements` name this document.

When `list_quality_questions` is not offered or says that quality targets are turned off, say so, ask the same way without the catalogue, and suggest ordinary criteria with `suggest_spec_change`.

## 2. Ask, one card at a time

Pick the questions that matter most for this document: first the ones behind its vague words, then the ones where a miss costs money, data or people's safety. In a requirements document ask what this feature needs; how the whole product is run, kept or paid for belongs to the constraints.

One card holds at most 8 questions; 4 to 6 are better. Write in the text before the card what you read and which kind of system you took, then the usual values of its questions, each with a link to its source. Then call `ask_questions` once, as the last thing you do.

For each question:

- Put the catalogue's question in the words of this system: "How long may a customer wait for the total after changing the cart, and with how many customers at once?" Ask for the numbers the sentence needs. The words in the sentence (what people do, which page) you fill in yourself from the document.
- Offer 2 to 4 answers that differ in what they cost, as complete answers with their numbers: "95 of 100 within 800 ms, with 500 customers at once". Say in the option where it comes from when it is a usual value: "2,500 ms in 75 of 100 visits (Core Web Vitals: good)". An option without a source says "my suggestion".
- Add the options "Not relevant here" and "Nobody knows yet", and `other: true`.
- Set `recommended` only for a usual value that has a source, or a number a document of the project already has. Never recommend a number that you made up.

When more questions matter, ask them on the next card after you wrote down the answers of this one.

### When something was measured

Targets out of measured values go into a spec's requirements: `suggest_measured_targets` takes no other document. When the document is the project's **Constraints and non-goals**, ask for no margin. Say what was measured, with the link, and that the requirements of a spec take these targets, with this skill there or with **Suggest targets** on the page **Measurements**; then go on with the questions above. Put no measured value into a sentence of `suggest_quality_targets`, and call no measurement the source of a target that `suggest_measured_targets` did not write.

In a spec's requirements, nobody has to guess a number that was measured. Ask about the measured values first, on a card of their own, because the document takes one set of targets at a time. In the text before the card give for each one its average, its worst day with the date, and the period, with a link to the page of measurements (`url`). When `hasMonthEnd` is false, say so: "These 20 days hold no end of a month, when the run usually takes longest", and offer "Measure a whole month first" as an option.

Then ask for the margin only, on the card (`ask_questions`), never in the text, one question for each measurement: "The nightly run ends at 05:25 on average, and at 06:50 on the worst day, 30 November. How much later may the new one end?" Offer 2 or 3 margins with what they come to ("Not later than today", "At most 30 minutes later"), "Not relevant here" and "Nobody knows yet", and `other: true`. The margin is in minutes for a time of day and in percent for the rest (`marginIn`). When `marginIn` is null, no target is made of the value, such as when a run starts, or a share: say what was measured, and ask for no margin. Set no `recommended`: how much worse the new system may be is the team's decision.

When nothing was measured and the documents say that a system runs today, name what is worth measuring (`toMeasure`), and say that the project's page **Measurements** takes the values as a CSV file. Then go on with the questions above.

## 3. Write the answers down

After each card, in the next answer:

1. Read the project's requirements writing rules with `read_skill` (`requirements-writing-rules`), unless your prompt carries them: the tool refuses the call until you have.
2. Call `suggest_quality_targets` once with the document, the kind of system, `called` (what the sentences call the system, as the document's other criteria do), the answered questions in `targets`, and those that are not relevant in `notRelevant`.
   - `answers` holds one text for each blank, numbers as digits, in the document's language, without a vague word.
   - `measuredBy` only when the person said how it will be measured, such as a load test before each release or a named report of the monitoring. Leave it out otherwise: the document's checks then list the target as without proof, which is true.
   - `notRelevant` needs the person's reason. When they chose "Not relevant here" without one, ask for it on the next card. Never write a reason of your own.
3. For margins, call `suggest_measured_targets` once instead, with the document, `called`, and for each target the `measurement` by its name and the `margin` the person chose: 0 for "not later than today" or "as today", 30 for "30 minutes later" or "30 % slower", a negative number for faster or earlier. `what` names the thing in words when its name is a code. The server writes the sentence with today's values; do not write one yourself.
4. An answer in other words ("as fast as our old shop") is no number yet: ask for the number on the next card, with what the project's documents say about it.
5. A question answered "Nobody knows yet", or not answered, is written nowhere. Name it at the end.

When the tool refuses the call, nothing was written: correct what it names and call it once more. When it says that a suggestion with targets waits, ask the person to accept or reject that one first. When the person's role does not allow suggestions, write the criteria in your answer instead.

A skipped card is not a yes: suggest nothing.

## 4. Say what you did

End with:

- each target by its number and its sentence, and which of them have no proof yet: a test case or a named measurement;
- the questions nobody could answer, each with who might know;
- the ones the person called not relevant, with their reason: an approver sees them too;
- of targets out of measured values: that the measurement is their source, and that a second file after the change shows whether the new system holds them;
- that nothing changes until a person accepts the suggestions in the document.

Then offer the next card when questions are left, and name them. Do not say that the list is complete: whether these targets are enough is the team's decision.
