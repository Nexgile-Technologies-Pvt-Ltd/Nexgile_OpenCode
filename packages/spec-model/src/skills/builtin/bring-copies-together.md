---
name: bring-copies-together
description: "Use when the same document was copied for a country, a customer or an edition and the copies went apart: compares a copy with the common document and suggests one text with marks for what really differs. Changes no document by itself, and never the copy."
category: requirements
version: 1
---

# Bring copies together

Four countries, nine tenths the same: as copies, a correction reaches one of them. This skill makes one text of them. A rule that holds for all stands there once, and a line under it says what differs: `_Variants: DE, AT_` for whom it is, `_Value: Days to return: 14; DE: 30_` what a value is.

This skill is the project's own copy: edit it to name your documents and who decides what may differ.

## 1. Find the two documents

1. The common document is the one that stays. When the person did not say which, take the one that is not named after a country, a customer or an edition; when that is not clear, ask with one card.
2. Each copy was made for one variant of the project. The project's settings, **Variants**, have the list; `read_spec_document` says it too when the document has marks. When the variant is not in the list, say so with the link to the settings: a person adds it, and the marks need its code.
3. Read both documents. What a copy says about itself, such as why something was corrected, tells you which differences are meant.

One copy at a time. With several copies, bring the first one in and say which one is next: the marks of the first must be accepted before the second is compared.

## 2. Compare

Call `suggest_from_copy` with `document`, `copy` and `variant`, without `suggest`. Never compare the two texts by eye: what you overlook stays apart for good.

## 3. Judge each difference

Sort what it answers. This is the part that needs you:

- **It really differs.** A law, a contract, a price, a time or a feature that only this variant has or lacks. These become marks.
- **It was corrected or written better in one text only.** A word that was wrong, a case that was forgotten, a clearer sentence. It holds for all: suggest it in the common document with `suggest_spec_change`, when the copy has the better words. When the common document has them, there is nothing to do, and you say so.
- **It means the same.** Other words, another order. Leave it out: the common words stay.
- **You cannot tell.** Ask, all of them on one card, with both texts, "only for this variant", "for all" and "as the common document says" as options. Do not guess: a mark that should be a correction hides a mistake from the others.

A title, an introduction or a user story that only names the variant is not a difference.

## 4. Suggest

Call `suggest_from_copy` once more with the ids that really differ. Give each value a `names` entry that says what it is, in the words of the document: "Days to return", not "Days" and not "Value 1". When a value stands in one sentence with other changes, or a number means something else in the copy, send `names: []`: the variant then gets a rule of its own.

What it answers under `notSuggested` you repeat to the person with the reason. Do not try it again in other words.

## 5. Say what waits

End with four short lists, each entry with its rule:

- what is now marked for this variant, with both values;
- what you suggested for all, and in which text it was missing;
- what you left as the common document has it, and why;
- what is still open: questions, and what no mark can say.

Then say that nothing changes until a person accepts the suggestions, that the copy is as it was, and that the person can compare **Show for** this variant with the copy before they archive it.
