# Systems that are no database

A chat can ask Salesforce, SAP, ServiceNow and Microsoft Dynamics as it asks a database. Each object of such a system, such as Account or Opportunity, is a table,
and each field is a column. The agent writes one statement, also one that joins several objects, and the platform works it out with as few calls to the
system as it can. Everything else is as it is for [a database](data-connections.md): what may be seen, hidden columns, [who sees which rows](data-rows.md), the record and the audit log.

They are there while the company map (`cloud.company_map`) and the databases of a chat (`cloud.data_agent`) are both turned on
([kill switches](../runbooks/kill-switches.md)). When one of the switches is turned off, the connections are kept, and nobody sees, asks or checks them.

The four were tried with made-up systems so far, which answer and refuse as the documents of each vendor say, not yet with a real account (#2425).

## Connect one

Make an account in the system for this purpose alone, with a role that can only read. Then open **Settings**, **Databases**, and choose the system under
**Connect a system that is no database**. The same four stand beside the sources of the company map, under **Map**, **Sources**.

| System | What it is asked over | How the account signs in | What to enter |
|---|---|---|---|
| Salesforce | REST, with SOQL | An app with the client credentials flow, whose user can only read | the address under My Domain, the consumer key and the consumer secret |
| SAP | OData, version 2 and 4 | A user with a password, or an OAuth client | the server, its port when it is not 443, and the path of each service in a line of its own |
| ServiceNow | the Table API and the Aggregate API | A user with a password, or an application with the client credentials grant | the address of the instance |
| Microsoft Dynamics | the Web API of Dataverse | An app registration in Entra ID that is an application user, with a secret or a certificate | the address of the environment, the directory and the client ID |

These systems keep moments, and a question asks for days. **Time zone** under **More settings** says by whose clock a day begins, such as `Europe/Berlin`. Without one it is UTC.

### Can the account only read?

The check reads the rights of the account in the system, and does it again every day and before the first question on each new connection. An account that can change one
record is refused, and the check names the object. Nothing in the platform can send a change to one of these systems: each call to its data is a `GET`.

SAP does not tell what an account may change. There the connection waits with **Look at its rights**. Somebody who looks after the databases looks at the roles of the
account in SAP, and confirms on the page that they only let it read. Who confirmed it, and when, stands on the page and in the audit log. After a change of the
place, of the account or of its secret it has to be confirmed again.

## Each person with their own sign-in

One account shows everybody the same records. Where people see different ones in the system, such as only the opportunities of their region, let each of them ask with a sign-in of
their own: open the connection, **Whose rows**, **Change**, and choose **With the person's own account** ([who sees which rows](data-rows.md#with-the-persons-own-account)). For the
objects where everybody sees their own records, a question then goes to the system in the name of the person, and the system decides what they get.

| System | How a person signs in |
|---|---|
| Salesforce, ServiceNow with an application, Microsoft Dynamics with a secret | **Sign in** under **Settings**, **Databases** opens a page of the system in a window of its own. The person agrees there. Nobody types a password into Nexgile. |
| SAP and ServiceNow with a user and a password | The person enters their own user and password, which is tried and kept encrypted. |
| SAP with an OAuth client, Microsoft Dynamics with a certificate | Not possible. These have one account for a program. |

Before the first person can sign in on such a page, whoever looks after the system lets its app do that. The address to send people back to stands on the page of the connection, with a button to copy it.

| System | What to add to the app that you made for the connection |
|---|---|
| Salesforce | The address as **Callback URL**, the OAuth scopes `api`, `refresh_token` and `id`, and the web server flow (authorization code). People need the right **API Enabled**. |
| ServiceNow | The address as **Redirect URL** of the application, and the grant type authorization code. |
| Microsoft Dynamics | The address as a redirect URI of the kind **Web** in the app registration in Entra ID, and the delegated permission `user_impersonation` of Dynamics CRM. |

- **What a person may change does not matter here.** Most people can change records in such a system with their sign-in. A question cannot: each call to its data is a `GET`.
- **What may be seen** in Nexgile stays what the connection says. Somebody who sees more in the system gets no more, and a hidden field stays hidden.
- **The sign-in is renewed by itself.** When the system does not renew it any more, such as after a new password or a long time without a question, the next question says so, and the person
  signs in again. The rest of the connection goes on.
- **Sign out** on the same page deletes what is kept at once, and tells Salesforce to forget it too. ServiceNow and Microsoft have no documented address for that: a person ends it there under their own apps.
- It is deleted as well when the person leaves the organisation, when the connection goes to another server, and when somebody chooses another way for the rows.
- **A question that is asked by the clock** ([questions](data-questions.md)) goes with the sign-in of the person who ordered it.

## Calls

Each of these systems counts the calls of a company, and other programs need some of them too. So the calls are limited, and not the bytes.

| Limit | At first | You can set |
|---|---|---|
| Calls for one question | 20 | 1 to 20 |
| Calls for all questions of the connection in a day (UTC) | 2,000 | 1 to 1,000,000 |
| How long a question may take | 60 seconds | 5 to 60 seconds |
| Rows of an answer | 1,000 | 1 to 10,000 |

Before a question is asked, the platform works out how many calls it needs. Where a condition does not say how many rows fit, it asks the system for their number, and
that is a call of the question too. A question that needs more calls than the limit is not asked. The agent hears how many it would be, and can ask for fewer days or for a sum. The
number of calls of each question stands in the record.

The sign-in, the look at the rights of the account before the first question (1 to 4 calls, again after ten minutes without a question) and the daily check are not counted
there. The daily check reads the list of the objects and what each of them has.

The calls that a question needs are taken from those of the day before it begins. So they stay counted when a program of the platform falls in the middle of it, and the question ends as stopped.

When the system says that it takes no more calls now, the platform waits as long as the system says and tries again. When the calls of the day are used up, the
answer says so, and nothing is half answered: a question gives all of its rows or none.

**A question with the company map asks a little more.** Beside a number Nexgile looks whether something is in it that whoever reads it has to know: credit notes without a minus, the budget
beside what came, two customers with one name, or `n/a` in place of a phone number. For that it asks the system a few small questions in the name of the same person, mostly one or two calls
each, and each stands in the record. Together they take at most the half of what one question may (10 calls at first) for what may be wrong in a sum, and as many for the rest. One that would
take more is left out, and so are all of them when three quarters of the calls of a day are used: the last quarter is for what people ask. The answer comes in any case.

## What is asked there, and what is worked out here

The platform sends conditions, sums and the order to the system where the system means the same with them as the statement. What the system cannot do, such as a join of
two objects, is worked out in the platform from the rows that are left, in a closed process that opens no file and no address, and nothing of them is kept. So the answer is the same as that of a database with the same rows.

- **A field of your own** (`Region__c`, `u_region`) is a column like every other.
- **The names of SAP** are short German words, such as `KUNNR`. Each column has the label that the service gives it beside its name, in the language of the connection.
- **Deleted and archived records** are not there. Salesforce leaves out archived tasks and events, and the description of the table says so.
- **Empty is empty.** Where a system writes an empty text, a zero date or a zero for "nothing", the table says so or has no value.
- **Money** is what stands in the field. Where a company has several currencies, the currency is a column of its own.

## Together with a database

With the [company map](company-map.md) one question can ask such a system and a database, for example the turnover of the ERP with the customers that have an open deal in Salesforce. What
holds for [questions over several sources](questions-over-several-sources.md) holds here too. The calls are counted for each question that goes to the system. In Salesforce, ServiceNow and
Microsoft Dynamics `Berlin` and `BERLIN` are one text, and so they are one group in such an answer. In SAP they are two.

## When something does not work

| What it says | What to do |
|---|---|
| The account can change something | Take the right away that the check names, then **Check now**. |
| The question needs too many calls | Ask for fewer days, or for a number instead of a list, or raise the limit of the connection up to 20. |
| The calls of today are used up | They begin anew at midnight UTC. Raise the limit of the day, when your contract with the system has room for it. |
| The system does not let the account see an object | The account sees what its role allows. Give the role the right to read it, then **Check now**. |
| Your sign-in is over | Press **Sign in again** under **Settings**, **Databases**. |
| The system did not let you in | The app of the connection does not let people sign in, or does not know the address to send them back to ([what to add](#each-person-with-their-own-sign-in)). In Salesforce the person may lack **API Enabled**. |
| The sign-in was refused | Look whether the secret or the password has run out. Enter a new one under **Change**. |

## For developers

The readers are in `packages/agent-runtime/src/connectors/sql/apps`: one file for each system, and the work that they share beside it. A Runtime connects the same
systems with the same readers ([business systems as tables](../agents/app-sources.md)), and there is more about how a question is taken apart. The made-up systems are in `infra/dev/fake-apps` and `infra/dev/fake-business`. To try a real account:
`bun run connection:prove database salesforce --settings <file>`.
