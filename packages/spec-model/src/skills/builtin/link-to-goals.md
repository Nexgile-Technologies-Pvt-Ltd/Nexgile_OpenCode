---
name: link-to-goals
description: "Use when requirements shall say which goal of the project they serve: proposes for each the goals that would miss something without it, once for all, and names those that serve none. Changes no document and removes nothing."
category: requirements
version: 2
---

# Link requirements to goals

Projects lose their way when the goals change and the requirements stay. This skill says once for each requirement which goal it is for. When a goal goes later, the project shows exactly what was there for it, and a person decides what stays.

This skill is the project's own copy: edit it to name your documents and who decides about goals.

## 1. Read what there is

Call `propose_goal_links` without `links`. It answers the goals with their numbers and the first requirements that serve none, with their text. Links that people accepted, and those that wait, are not in the list: they stay as they are.

When it says that no goal has an ID:

1. Read the document **Problem and goals**, or the product document that says what the project is for.
2. Suggest with `suggest_spec_change` that each goal begins with an ID, in the order of the document. Change no other word. An ID that stands there already stays, and a number that was taken out is not used again.

   An ID counts only where a list item, a paragraph or a heading begins with it. Goals that share a sentence ("Goals: to take orders by phone, and to bring each parcel to the right clinic") become a list, each with the words it has:

   ```markdown
   - GOAL-1: to take orders by phone
   - GOAL-2: to bring each parcel to the right clinic
   ```

3. When the document has no goals, or only features written as goals, ask the person what the project is for, with one card. Do not make up a goal.
4. Say that the links come after somebody accepted the IDs, and stop.

## 2. Judge each requirement

Ask of each goal: would it miss something if this requirement were not there? A yes is a link.

- **One goal is usual, two are possible, three are a warning.** "It helps everything" is no link.
- **Take the goal from what the requirement does,** not from words both have. A list of open invoices that mentions a clinic is not for the goal about clinics that order.
- **The rule counts, not the user story,** when the two say different things. A story can name a benefit that no rule brings.
- **A requirement that carries another one serves the same goal.** A sign-in, a number or a check that something else needs is not without a goal.
- **None fits: leave it out.** That is a finding, not a gap to fill. Never stretch a goal for it, and never suggest a new one so that it has a place.
- **You cannot tell.** Ask, all of these on one card, with the goals that could be meant and "none of them" as options.

A goal that `declined` names for a requirement was refused by a person: do not propose it again.

## 3. Propose

Call `propose_goal_links` with the links of the page, and with `cursor` for the next one, until there is no next page. Write each reason as one sentence: what the goal would miss without this requirement. "Supports GOAL-2" says nothing.

What the call refuses, it says with the reason. Correct a wrong number or place once; repeat the rest to the person.

Write nothing else. Do not add the IDs to the requirements, do not change a goal, do not delete a requirement and do not make a task.

## 4. Say what you found

End with three short lists:

- **Without a goal:** each requirement that serves none, with its spec and number, and one sentence on what it does. A person decides whether a goal is missing or the requirement is not needed.
- **Goals without a requirement:** nobody works on these yet.
- **Not sure:** what you asked, and links you would look at first.

Then say how many links you proposed, that none counts before a person accepts it, and give the link to the page **Goals**.
