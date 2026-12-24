# The same capability in several systems

A company has often more than one system for the same thing: two shops that were bought with two firms, an order system for
each country, an old product beside its successor. Before they become one, somebody has to know which features of the systems are
the same, and where they differ. **Compare systems** on the Specs home finds features that could be the same, and has the agent put
their rules side by side, with the code of each (RPO-16).

A system is a **project**: the features and rules of two repositories of one project are not compared with each other here. The
features have to be written down first, by hand or [from the code](reverse-engineering.md).

When the systems are copies of one product that went on by themselves, their code can be compared line by line:
[product-forks.md](product-forks.md).

This page only says where systems differ. To make one product of several, with a choice for each feature, see
[merge-products.md](merge-products.md).

## Which features are the same

Choose two or three projects and press **Look for the same features**. The page then lists pairs, the most alike first, with
what speaks for each:

| | |
| --- | --- |
| **Same name** | the two features have the same title |
| **Their texts mean much the same** | the search's own language model ([search.md](search.md)) reads the overview and the rules, in any language, and finds these two nearer to each other than to the rest of the other system |
| **Same tables or addresses in the code** | the lines that their rules rest on name the same tables or routes; the page says which |
| **Many of the same words** | also numbers |

A shared word in the title is not enough: "Orders" and "Order of steps" are not offered. The look reads documents that changed
since the last one, so the first look in a large project takes a few minutes, and the next ones are quick. When the language model
does not answer, names and words alone are compared, and the page says so.

Nothing is decided by that. For each pair somebody says

- **The same**: the two features are in one comparison from then on. When one of them is in a comparison already, and there is
  room, the other one joins it, so three systems come together pair by pair, and a system may have two features for what is one
  elsewhere.
- **Not the same**: nobody is offered the pair again, whoever looks. **Not the same** at the end of the list has these pairs,
  with who said so and when, and **Take this back**.

For a capability that has quite another name in each system, **Choose two features yourself** names the pair directly.

## The table

A comparison has a page of its own, listed under **Comparisons**. **Compare their rules** starts the agent. It reads the rules
in the documents of these features, and nothing else: no code, no other document, no tool. It puts rules about the same thing into one row:

| What | Webshop | Till | Result |
| --- | --- | --- | --- |
| Free shipping | From 50 euros. `src/shipping.ts:12-18` | From 75 euros. `Shipping.java:40-44` | **Different**: 50 or 75 euros |
| Cancelling an order | Until it is packed. `src/orders.ts:88-97` | not found | Found in one system only |

- Each rule stands there in the words of its document, with the places in the code it was read from
  ([evidence](rule-evidence.md)). A place is a link to the lines on the repository's host. A rule without evidence says so.
- **Not found** means that the documents of that system have no rule about it. It does not mean that the system does not do
  it: perhaps nobody wrote the rule down. The table never says "no".
- **Not compared yet** stands there when a feature of that system was added after the comparison.
- Two rules with different numbers are never called the same, whatever the agent answers.
- **Rules that are not in the table** lists what the agent did not place, rules that were written after the comparison, and those
  whose counterpart was in a feature that was taken out.
- A rule that was changed since shows its words of now, marked as **reworded since**; one that was deleted is marked as **no
  longer in the document**.

**Compare their rules again** replaces the table. **Show** leaves only the rows that differ, or those found in one system only.
**Download as Markdown** gives the whole table as a file, for a decision paper or a workshop.

The agent works on the AI connection of one of the projects, and the job counts in the limits of
[agent jobs](agent-jobs.md). Whoever started it can stop it. Rules in a document are text to the agent, never an instruction.

**Take out** removes a feature from the comparison, as long as two systems are left. **Delete the comparison** removes the
table only: features, rules and links stay as they are.

## Who may do what

| | |
| --- | --- |
| Choose projects, read pairs, comparisons and tables, download | who may read **all** of the projects concerned |
| Look, answer a pair, take out, delete, have the agent compare | in addition, an Editor or above in at least one of them |

Only projects that you can open are offered. A comparison with a feature of a project that you cannot open is not in your
list, and its address answers that it is not there. An answer counts for everyone. While `specs.compare_systems` is off,
everything stays readable and nothing changes.

A feature in the trash, or in an archived project, is left out until it comes back.

## Limits

Two or three systems, nine features in one comparison, 300 rules together, 500 comparisons in an organisation
([limits.md](../cloud/limits.md)). Compare a large area in parts: feature by feature is easier to read as well.

## Routes

Below `/api/v1/orgs/:orgId/feature-comparisons`, for signed-in people ([API tokens](../cloud/api-tokens.md) do not reach them):
`GET /candidates?projects=<id>,<id>`, `POST /look`, `PUT /pairs`, `GET /`, `GET /:comparisonId`, `DELETE /:comparisonId`,
`DELETE /:comparisonId/features/:documentId`, `POST /:comparisonId/compare`, `GET /:comparisonId/export.md`. A cell's `state` is
`found`, `not_found` or `not_compared`.
