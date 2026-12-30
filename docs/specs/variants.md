# One text for several countries, customers or editions

A product for four countries is nine tenths the same in each of them. Written as four documents, a correction reaches one
of the four. With **variants** (SCP-10) a project keeps one text: a rule can say for which countries, customers or editions
it is, and a number in it can have another value for some of them. This page is for people who use the app and for
developers.

A project without a list of variants looks and works as if this page did not exist, and exports byte for byte the same.

## The list

A project's **Settings**, **Variants**, says what the text is written for: a list with a name, such as Country, and in it
each variant with a short **code** (`DE`) and a **name** (Germany). A second list, such as the edition, makes combinations:
Germany and Professional. A project has at most 2 lists and 50 variants in both together.

Codes are what the documents hold. Letters of every script, digits, and single dots, dashes and underscores inside are
allowed. Words that the marks use themselves are not: "not", "except", "all", and in German and French "nicht", "außer", "alle",
"sauf", "tous" and "toutes". Capitals do not matter. In one list each name is there once.

Changing a variant's name changes nothing in the documents. Removing one, or giving it another code, asks first: the
documents stay as they are, and each rule that names the old code shows an error in the checks until somebody changes it.
When two people change the list at the same time, the second one gets the other's change into the form and saves again.

Below the list, **What each variant has** counts for each one: the rules only for some, the rules not for it, the values
nobody gave, and how many of its test cases passed last. Then the documents with differences, with their errors.

This is not the list of [places](places.md), which says where an old and a new system run while one takes over from the
other.

## A rule for some only

Put the cursor in a rule and choose **Variants and values** in the document's menu, under **Add to the text**. **This rule is** says for whom:

| Choice | What it means |
|---|---|
| For all | As every rule without a mark |
| Only for some | For those you tick. One of each list is enough: with Germany, Austria and Professional it is for the edition Professional in Germany and in Austria |
| Not for some | For everybody but those you tick |

A rule is a requirement, one of its acceptance criteria, an item of a list, a paragraph, or a heading. A heading's mark
counts for all under it, and a requirement's for all its criteria. A rule inside another is only for those both are for.

**What differs in it** gives a number or a few words another value for some. Choose the words, such as "14", or type them, give the value
a name, such as "Days to return", then the value for everybody else and one for each variant that has another. The rule then
has the name in place of the number, and the values are listed under it. Change one there later, or in the text. When the
rule says the same number more than once, such as a limit and the message that names it, the value takes all these places:
untick **Also here** at one that means something else.

A rule that is itself only a suggestion says so: accept it first. In Suggesting, the same dialog makes a suggestion. A Commenter does not have it: they can suggest other words in a line, but
not a line of its own, so they say in a comment for whom a rule should be.

### How it is written

The document holds two lines in italics below the rule. You can also type them: Shift and Enter begins a new line in the
rule, and Ctrl and I (⌘ and I on a Mac) writes in italics.

```markdown
3. WHEN a customer sends goods back within {Days to return} days THEN THE shop SHALL refund them

   _Variants: not CH_

   _Value: Days to return: 14; DE: 30; FR: 14 plus holidays_
```

| Line | Meaning |
|---|---|
| `_Variants: DE, AT_` | Only for these |
| `_Variants: DE, AT, PRO_` | For Professional in Germany or Austria: codes of one list are alternatives, codes of two lists must both be true |
| `_Variants: not CH_` | For all but this one |
| `_Value: Days to return: 14; DE: 30_` | 14 for all, 30 for Germany. `{Days to return}` in the rule stands for it |
| `_Value: Days to return: DE: 30; AT: 14_` | No value for all: each variant that the rule is for needs its own |
| `_Value: Days to return: 14; DE: 30; DE, PRO: 60_` | The entry that names more lists counts: 60 for Professional in Germany |

A document in German has `_Varianten: nicht CH_` and `_Wert: …_`, one in French `_Variantes: sauf CH_` and `_Valeur : …_`.
Every document understands all of them. A value can be used in other rules of the document too, by its name in `{ }`; when
two rules have a value of the same name, each rule takes its own.

**A rule of a feature outside its document**, in the list of rules, for an expert who checks it, in a test case or for an agent,
has its values behind its words: "Goods come back within {Days to return} days. (Days to return: 14; DE: 30)". What people and
agents say of a rule is said of these values too. When one of them changes, somebody has to confirm the rule again, the lines of
code named for it were named for an earlier wording, and its test cases ask whether they still fit. A test case can be below, at
or above each value. An expert who corrects the rule changes its words; a value is changed in the document.

The lines are part of the text. An export to a repository, a download of the Markdown, an import and an edit in Suggesting
keep them, and an agent that reads the file sees them.

## Read it for one variant

**Show for** above a document shows the text of one variant: rules that are not for it are gone, and each value stands in
its place. It is worked out from the common text each time and never kept, so a change to a common rule is in every
variant's text at once. Rules keep the numbers they have in the document. The text is for reading: to change something, go
back to the whole one, or click the place.

A value that nobody gave is not an empty place. The text says `[Days to return: no value for AT]`, a line above it names
each such place, and the checks have it as an error.

**Show for** is there when the project has a list and you see the whole project. It is not for guests, for people with only
[a part of the project](areas.md) or for somebody a single document is shared with: the list may name your customers. They read
the common text with its marks.

### As a file

**Text for** in the dialogs **Download as one file** and **Download as Word or PDF**, on the pages of the
specs, the product and the design documents, and **Download this text** under **Show for** make the file for one variant.
Its name has the code (`requirements-de.md`). Comments and suggestions are about the common text, so they cannot go
into it. A download of the whole spec or project, and the export to a repository, always have the common text.

## Checks

The [checks](checks.md) of a document look at its marks when the project has a list:

| Code | What is wrong | Severity |
|---|---|---|
| `SPEC_VARIANT_UNKNOWN` | A line names a variant that the project does not have. The rule stays in every variant's text, with its mark, until that is settled | error |
| `SPEC_VARIANT_VALUE` | A value is missing for a variant that the rule is for | error |
| `SPEC_VARIANT_VALUES` | Two values can both count for a variant | error |
| `SPEC_VARIANT_NONE` | A rule is for no variant at all | warning |
| `SPEC_VARIANT_NAME` | `{…}` in a rule names no value, and the rule has one that its text does not use | warning |
| `SPEC_VARIANT_UNREADABLE` | A line that names no variant or no value, or a second `_Variants: …_` in one rule | warning |

A finding stops nobody from approving, as no other finding of the checks does.

## Tests

A [test case](tests.md) can be for some variants only, as a rule can. A test run can be made for one variant: it then takes
the cases that are for it, names those it left out, and its results count for that variant. A case's page shows the latest result
for each one, so "the refund works in Germany and not in Austria" is two lines and not one. The list of test cases has a
filter for a variant.

A case needs no copy for each country. Its steps are one text; what differs by a value is in the requirement it checks. Cases
that the agent drafts are for all: choose on a case's page which variants it is for.

## Bring copies together

Many teams start with copies. **Ask the agent** in the project's **Settings**, **Variants**, under **Bring copies together**,
opens the agent with the skill [Bring copies together](skills.md#bring-copies-together). It compares the common document
with the copy that was made for one variant, also when the copy is in another project that you can open, and tells apart:

- what really differs, which becomes a mark or a value;
- what was only corrected or written better in one of the two, which it suggests for all;
- what means the same;
- what it cannot tell, which it asks.

A number that the common document has as a value already, with the same values, takes that value's name.

All of it comes as suggestions in the common document. Nothing changes until a person accepts them, and the copy is never
changed: compare **Show for** that variant with it, then archive it yourself. The agent takes one copy after the other.

When it is the code that was copied for a customer, **Forks** on the Features page finds what each copy does differently, and
suggests it in the common feature for the variant with the name of the fork: [product-forks.md](product-forks.md).

## Who may do what

| | Viewer, Commenter | Editor and above | A part of the project, guest |
|---|---|---|---|
| Read the list and what each variant has, Show for, files for one variant | Yes | Yes | |
| Change the list | | Yes | |
| Mark a rule, give a value | | Yes | Editors, by typing the lines |
| Make a test case or a run for a variant | | Yes | |

The list has no right of its own: it needs `specs.document.read` and `specs.document.edit`. Another organisation's project
answers 404.

## For developers

| Part | Where |
|---|---|
| The two lines; the text of one variant; the checks; the comparison of copies. Pure and browser-safe | `packages/spec-model/src/variant-{marks,view,checks,copies}.ts` |
| The lines in the editor's document: which block a rule is, and changing its lines as an edit or a suggestion | `packages/spec-editor/src/variant-{lines,copies}.ts` |
| The list (`spec_project_variants`), what each variant has, the kill switch | `apps/platform-api/src/specs/variants/` |
| `read_spec_document` with `variant`; [`suggest_from_copy`](mcp.md#suggest_from_copy) | `apps/platform-api/src/mcp/tools/{read-spec-document,suggest-from-copy}.ts` |
| The settings, the dialog, Show for, the choice in downloads and tests | `apps/web/src/specs/variants/` |

| Route | Right | What |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/variants` | `specs.document.read` | `enabled`, `dimensions` (each a `name` and its `variants` with `code` and `name`) and `version` |
| `PUT …/variants` | `specs.document.edit` | The whole list, with the `version` it was read at; 409 `version_conflict` with the list as it is now; 400 `validation_failed` for a code or name that is there twice, more than 2 lists or more than 50 variants |
| `GET …/variants/state` | `specs.document.read` | What each variant has, from the 2,500 documents that changed last and at most 16 MB of text (`unread` counts the others) |

`variant` in the query of a document's Markdown, of the combined download and in the body of a Word or PDF file names one
code of each list at most (`DE` or `DE,PRO`); a code the project does not have answers 400 `validation_failed`. With only
one of two lists named, the marks of the other stay in the text.

A document does not know which variants a project has, and the list does not know which rules name them. So a list can be
made after the text, and a document can be imported before the list is there.

The project's activity and the audit log have `specs.variants.changed` with how many lists and variants there are, never a
name. The [kill switch](../runbooks/kill-switches.md#specsvariants) `specs.variants` turns everything off but the marks,
which are then only text.
