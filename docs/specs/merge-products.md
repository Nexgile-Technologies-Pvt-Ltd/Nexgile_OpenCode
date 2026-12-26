# Bring products together

After a merger there are two shops. Each has a hundred features and somebody who wants to keep all of them. RPL-8 puts the features of two
or three products side by side, asks for one choice for each, and makes the feature tree of the new product from the choices.

Open **Features → Bring products together** (`…/specs/<KEY>/merge`) in the project of the **new** product. The products that become one
have projects of their own, with [features](features.md) that somebody wrote or that were [recovered from the code](reverse-engineering.md).

**What it does not do:** it decides nothing and gives no points. It changes nothing in the old products.

## Put them side by side

**Name the products** asks for a name, two or three products and the place in the new one where the features go. A product is a project, or
a part of its feature tree. A part of the new project itself can be a product too, as long as the parts do not lie in each other.

**One row is one thing that the products do.** Features of the same name stand in one row at once: capital letters, accents and signs do not
count. A name that a product has twice, such as "Overview", counts only when the features above it have the same names too. Everything else
gets a row of its own. Two shops with 40 features each, of which 25 have the same name, make 55 rows.

- **Make them one row** joins rows that are the same under different names. The first ticked row takes the features of the others.
- **Split** gives features that are not the same a row of their own.

Both take back the choice and the described difference, because the row is not the same any more.

A feature that somebody adds to an old product later comes into the rows by itself. A deleted one stays in its row, marked as deleted.

## What a row says

- Each product's feature with the features above it, its number of rules, and a link to it.
- What people type with **Edit**, because no document says it: **how many customers use it, since which year it is there, the risk and the cost** of
  taking it over. It can still be typed when the feature is in the new product already.
- **Which contracts promise it.** When a contract in the [demands](demands.md) of the old product asks for the feature, or for one above it, the clause
  stands at the feature. A clause of a list that only named people see is counted, and not shown.
- **How the products differ**, in one to three sentences.

**Have the agent compare them** opens Ask the agent with the request filled in. The agent reads the rows without a choice, a few at a
time. For each it proposes the difference in at most three sentences, with rules of each product and the place in the code that they rest on, or says
that a row of another product is the same feature ([mcp.md](mcp.md#propose_merge)). **Nothing counts until a person accepts it.** When a
feature or one of those rules changes later, the row says that the difference may be out of date.

## Choose

A row has one of four choices, each with a reason and an owner:

| Choice | In the new product |
| --- | --- |
| Take from one of the products | its feature, with its text |
| Build new | a feature with the name only |
| Drop | nothing |
| No choice yet | nothing; the row is listed as open |

Tick several rows to choose for all of them. A product can be taken for all of them only when each row has it. Before you save, the dialog names the
features that a contract promises and that are not taken. A chosen row says how many customers use what is not taken, and for how many
features nobody has typed a number.

**The numbers of each product add up**: taken from here, another product's is taken, built new, dropped, and no choice yet are together all of
its features.

## The new product

**The new product** shows the features as the choices make them, each below its parent, and the rows without a choice by name.

**Add the features** makes them in this project. While rows have no choice, you have to say that they stay open; add their features
later in the same way. What the project had before stays as it is.

- A feature that is taken is a copy of the old text under its new name. Its rules keep their ids; only an id that this project uses
  already gets a new number. **A place in the code stays as a name, not as a link**, for example `acme/shop/src/till.ts`: it belongs to
  the old product's repository. The pair in the list below leads back to the old rules.
- Lines that say for which [variants](variants.md) a rule is come along. When this project does not have such a variant, the page names it
  and links to the project's list: until it is there, the line says nothing.
- When one of the old features has a partner in this project already, that one is used, and nothing is made twice.
- From then on the row keeps its choice, its name and its features. When the feature is deleted in the new product, you can choose again.

**Each product has its own list of old and new**, an ordinary [parity plan](parity.md) against this project: **Old and new compared** at the
product opens it. Adding the features fills it in: what was taken is kept, what another product does or what is built new is changed, for the
reason of the choice, and for what is dropped a second person is asked to agree there. When that person does not agree, the feature is open
again in the list, and the product and its row here say that it is not dropped: choose again. (A personal space has nobody else: there it
is dropped at once.) Rules are compared there too.

## Who can do what

| | |
| --- | --- |
| Start | who may edit this project's documents, and those of the old products they name |
| See the rows, the typed numbers and the choices | who reads this project |
| See rules, clauses, described differences and links of a product | who reads that product's project as well |
| Choose, edit, join, split | who may edit this project's documents and reads **every product in the row** |
| Add the features | who may edit this project's documents and reads **every** product |
| Delete | an owner or admin of this project |

Good to know:

- At most 5 of these in a project, with 3 products each. Up to 100 rows can be chosen for at once, and up to 20 made one.
- Deleting takes away the rows, the choices and their reasons. The features that were added stay, and so do the products' lists of old and
  new. A list cannot be deleted before.
- The owner of a choice shows in [handing over work](handover.md) until the choice is carried out.
- Kill switch `specs.product_merge` ([kill-switches.md](../runbooks/kill-switches.md)): while off, everything can be read and nothing
  changes. Starting and adding features also need `specs.parity`.
