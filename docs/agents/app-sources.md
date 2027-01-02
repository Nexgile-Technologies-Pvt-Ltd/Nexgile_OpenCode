# Salesforce, SAP, ServiceNow and Dynamics 365 as tables

Salesforce, SAP, ServiceNow and Microsoft Dynamics 365 are no databases, and nobody may look into the databases below them. The Runtime asks them like one all the same: each object, service set or table of the system is a table, each field is a column, and a question is a `select`. So a [package](package-format.md), a [question in plain language](questions.md) and the [business map](business-map.md) work with them as with a [database](databases.md). Nothing in the systems is ever changed: every call is a `GET`, and there is no code that could send another one.

What agents *do* in these systems, such as opening a case, stays with their [ready connections](ready-connections.md). The two do not know each other, and each has an account of its own.

An area has it with the part `app_sources` beside `connections`: on the page [**New parts**](new-parts.md#turn-a-part-on-and-off), "Business systems as tables", or with `features: [connections, app_sources]` in the settings file. Without the part these systems are not among the databases of the page, the settings file with one of them is refused, and a connection that is there is not asked.

So far this was tried with strict made-up copies of the four systems, which refuse what the documents of their makers refuse, and not with a real account. [Check a connection](check-a-connection.md) does it with yours.

## What happens with a question

```sql
select a.Name, sum(o.Amount) as total
from Opportunity o join Account a on a.Id = o.AccountId
where o.StageName = 'Closed Won' and o.CloseDate >= date '2026-10-01'
group by a.Name order by total desc limit 10
```

1. **The system says what it has.** Which objects and fields there are, and of which type, comes from its own description and never from a guess. What the account may not read is not there.
2. **The question is taken apart.** Conditions, sums, the order and the first rows go to the system where it can do them itself and gives the same answer as the rest of the question. Everything else is worked out after that.
3. **The system counts first.** How many records fit is asked before one of them is read. When the question would need more calls or more records than the connection allows, it is not asked, and the answer says both numbers and what to do: a shorter time, or a sum in place of each record.
4. **The records come page by page**, with only the fields that the question names.
5. **The rest is worked out** in the [closed process](questions-across.md#what-holds-it-back), which opens no file and no address, and ends with the answer. Nothing of the records is kept.

Statements are SQL in the words of DuckDB, for all four systems. A read of a package names its table or its query as for any [database](databases.md), and a value stands beside the text of the query, never in it.

## Limits

| Limit | Value | What somebody reads |
| --- | --- | --- |
| Calls for one question, its counts among them | 20, or fewer with `most_calls` | "This question needs more than 20 calls to Salesforce. …" It is refused before the records are read |
| Records for one question, of all its tables | 10,000 | "This question needs 48,000 records of SAP, … It was not asked." |
| Time of one question | 20 seconds, or `most_seconds` (1 to 60) | "… did not answer within 20 seconds." |
| Rows of the answer | `most_rows`, as for a [database](databases.md#what-a-question-may-read) | |
| At the same time | `at_once` | The others wait |
| Calls of all questions in a day | `per_day`; without it, no limit | "… the Runtime may make 5,000 calls there on one day, and has made them today." The run [waits for the next day](connections.md#the-calls-of-a-day) |

- **The other programs of the company keep their calls.** Salesforce says with each answer how many of the day's calls are used. From 90 % on, or from what `kept_for_others` says, the Runtime asks nothing more until there is room again, and [the runs wait](connections.md#the-calls-of-a-day).
- When the system says that it is asked too often, a call waits as long as the system says, and never longer than the question may take.
- What the objects are like is asked again after ten minutes, so a new field is there by then.

## Connect one

On the page, **Connections**, **Add a connection**, **Database**, the four stand behind the databases. The steps are those of [a database](databases.md#connect-a-database-on-a-page). The **test** asks the system what the account may do, and tries nothing: an account that could change one object is refused, with its name. So make an account for agents alone.

### Salesforce

1. Make a **permission set** with "API Enabled" and, for each object that agents may see, "Read" and "View All" and nothing else. In each object, leave the fields that they must not see without "Read Access".
2. Make a **user** for the agents with the licence "Salesforce Integration" and this permission set.
3. In Setup, **External Client App Manager**, make an app with OAuth, the scope "Manage user data via APIs (api)" and the **client credentials flow**, and choose the user as "Run As".

```yaml
system: salesforce
host: acme.my.salesforce.com
client_id: 3MVG9…                # the consumer key of the app
```

The secret of the connection is the consumer secret.

- A deleted record, and a task or an event that is archived after a year, is in no answer.
- Where the company has several currencies, a sum of amounts is worked out from each record, because Salesforce would turn them into one currency first.

### SAP

SAP is asked over its OData services, version 2 and 4. Name the services whose records agents may see. Nothing else of the system is asked.

1. Activate the services (transaction `/IWFND/MAINT_SERVICE`, or a communication arrangement in S/4HANA Cloud).
2. Make a **technical user** with a role that holds "S_SERVICE" for these services alone, and only the activity 03 ("Display") for what is behind them.

```yaml
system: sap
host: sap.acme.example
client: "100"                    # without it, the usual one of the server
services: |
  /sap/opu/odata/sap/API_SALES_ORDER_SRV
  /sap/opu/odata/sap/API_BUSINESS_PARTNER
language: de                     # of the names of the fields
user: NEXGILE_READS
```

With `sign_in: oauth`, `token_url` and `client_id`, and `scope` where your SAP asks for one, the secret is the client secret.

- A table is called like the set of the service, such as `A_SalesOrder`. When two services have one of the same name, write the service in front of it: `API_SALES_ORDER_SRV.A_SalesOrder`.
- SAP has no "no value": an empty text is `''`, a number without a value is 0, and a day without one is empty in an answer.
- A service of version 2 adds nothing up, so a sum there is worked out from each record. Where a service asks for a condition, such as a company code, the refusal names the field.
- SAP does not say what a user could change, so the test cannot prove it. It says so as a warning, and the role of the user is what holds.

### ServiceNow

1. Make a **user** with "Web service access only", the role `snc_read_only`, and the roles that read the tables that agents may see. It also has to read `sys_db_object` and `sys_dictionary`, in which ServiceNow describes its tables.

```yaml
system: servicenow
host: acme.service-now.com
user: nexgile.reads
```

With `sign_in: oauth` and `client_id`, the secret is the one of an application with the client credentials grant, which acts as this user.

- ServiceNow takes no notice of a name that it does not know, and gives more rows then. So each name is looked up in its dictionary first, and each condition is looked at once more when the records are here.
- It counts before the rights to each record. A sum is worked out only from records that the account may read, so it never tells of others.
- A field that the account may not read in one of the records is refused by its name, and never comes as empty.
- An amount has six digits behind the point, and more where its field says so (`scale=9` among the attributes of the field, up to 15). So an exchange rate is never rounded before a question works with it.

### Dynamics 365

1. Register an **app** in Microsoft Entra, with a secret or a certificate. It needs no permission there.
2. In the Power Platform admin center, **Environments**, your environment, **Settings**, **Application users**, add the app as a user.
3. Give this user a **security role** that has only the privilege "Read", at the level "Organization", on the tables that agents may see.

```yaml
system: dynamics
host: acme.crm4.dynamics.com     # the address of the environment
tenant: acme.onmicrosoft.com
client_id: 11111111-2222-3333-4444-555555555555
```

With `sign_in: certificate`, the secret is the certificate with its key. In the clouds for governments and in China, the address of the sign-in follows from the host.

- For Dynamics 365 "Müller" and "MULLER" are one text. The Runtime looks at each record once more, so a condition means the same as in every other database.
- A column with security that the account may not read is no column of the table.
- More than 50,000 records are added up in parts. Amounts in several currencies are never one sum, unless the question adds up the amounts in the base currency (`…_base`).
- An exchange rate has twelve digits behind the point, as Dataverse keeps it. An amount of money has four, and up to ten where its column or its currency says so.

## When something changes meanwhile

- **A list that grows while it is read** has each record once. What came after the question began may be in the answer or not.
- **The system counts more records than it gives**, or a page is not what its description says: there is no answer, because what is worked out of a part would be wrong.
- **The sign-in ends**: the Runtime signs in once more by itself. When the account was taken away, the read says so, and nothing of the answer is shown.

## For developers

The code is in `packages/agent-runtime/src/connectors/sql/apps`: `app.ts` is what a system has to be able to do, and has no method that writes (`__tests__/only-reads.test.ts` looks for one). `reading.ts` takes a statement apart, and `session.ts` counts, reads and works out. The made-up systems are described in [made-up-company.md](made-up-company.md). In `__tests__/random.test.ts` thousands of questions put together by chance have the same answer as PostgreSQL with the same rows, and `__tests__/tries.test.ts` has the ways around the limits and rights that somebody has tried.
