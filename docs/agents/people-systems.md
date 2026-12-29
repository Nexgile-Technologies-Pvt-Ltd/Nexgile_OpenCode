# Systems for people and absences

This page says how an administrator connects each system for people of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **The agents see what they need for the work, and no more.** They read who somebody is, what they work as, in which unit, for whom, and when they are away. No action gives a date of birth, a wage, a grade or a reason for an illness, also when the system sends it along.
- **What says something about a person is marked.** Each action and each start says which of its fields hold a name, a mail address, a phone number or an address. An area that [hides names from the model](personal-data.md) then hides them there also when the value alone does not show it: "April Summer" is a person, and nobody has to guess.
- **An absence is asked for once.** A second one on the same days is refused, by the Runtime or by the system itself, and the step says why. When an answer gets lost, the Runtime looks for the request before anybody tries again.
- **The rules of the company stay where they are.** The Runtime does not approve an absence. It asks for it, and the manager answers in the system, as for a request that somebody has typed there. An approval in a package comes before that, and is another one.
- **Whoever asks is the account of the connection.** The record of the system names this account, and the [record](record.md) of the run says for whom and why.

## Workday

```yaml
people:
  kind: app
  settings:
    app: workday
    sign_in: { certificate: { client_id: the-client-id, user: ISU_Nexgile_Agents } }
    fields:
      host: wd2-impl-services1.workday.com        # the host of the REST services
      pages: impl.workday.com                     # the host where people sign in
      tenant: acme_dpt1
  secret: { env: WORKDAY_KEY }                    # the private key that belongs to the certificate, as PEM
```

**Where the two hosts and the tenant stand.** An administrator opens the task "View API Clients" in Workday. The page shows the "Workday REST API Endpoint", such as `https://wd2-impl-services1.workday.com/ccx/api/v1/acme_dpt1`, and the "Authorization Endpoint", such as `https://impl.workday.com/acme_dpt1/authorize`. The setting takes the host alone.

**Signing in.** There are two ways:

- **As a program, for work that nobody sits beside.** An administrator does this in Workday:
  1. "Create Integration System User": an account that is only for the agents, such as `ISU_Nexgile_Agents`. It signs in to no page.
  2. "Create Security Group", of the kind "Integration System Security Group", with this account in it. "Maintain Permissions for Security Group" says what the group may see and do.
  3. "Register API Client": the grant type "Jwt Bearer Grant" and the certificate (`x509`). Choose the functional areas from the table below, and no other ones.
  4. "Activate Pending Security Policy Changes". Without this step nothing holds yet.
- **As a person** who agrees on the page of Workday. Register the client with the "Authorization Code Grant" and the address of the Runtime that the page of the connection shows. Then every call sees and does what this person may.

| What the agents do | Functional area of the client |
| --- | --- |
| Find and read people, and who works for somebody | Staffing |
| Units of the company, and who leads somebody | Organizations and Roles |
| Kinds of absence, what is left, absences, asking for one | Time Off and Leave |
| Where a request stands, taking one back, reports, and every start | System |

Workday tells nobody which areas a client has. So the page of the connection cannot say what is missing before the first call, and the step that is refused names the area.

**Absences**

- **"Ask for an absence" takes the kind by its name or its number.** The names are those of your company, in the language of the account. "Find the kinds of absence" lists what this person can have on this day.
- **Only days on which the person works are asked for.** Workday says which these are. A week from Monday to Sunday is five days, and a request for a weekend alone is refused with a sentence.
- **Half a day:** `dayQuantity: "0.5"`, in the unit of the kind, which is days or hours.
- Some kinds need a reason, and some people have two positions. Then the step names what there is to choose from.
- **A warning of your company stops the request**, for example that somebody asks too late. The step says it in the words of Workday. `despiteWarnings: true` asks all the same. Give it only when a person has read the warning.
- **A leave, such as parental leave, is not entered here.** Workday takes one only on its own pages. "Find absences" shows it.
- **"Take back an absence"** cancels a request that still waits, and rescinds one that is approved. Rescinding can need the yes of the manager again.
- **When an answer gets lost,** the Runtime looks for the request that this account has begun for this person since then. Give a `comment`: when several requests for the same person go out at the same moment, only the comment tells them apart. Without it nobody guesses, and a person looks.

**Reports**

- **What the other actions do not give, a report gives.** Somebody in the company makes a custom report of the type "Advanced", switches on "Enable As Web Service", and shares it with the account of the connection.
- In the package, name the owner and the name as they stand in its address, such as `lmcneil/Headcount_by_Unit`, or paste the whole address. What the report asks for goes into `prompts`.
- **The columns are those of your company.** The package names the ones that it needs, and Studio lists them when it can read the report. Workday leaves out what is empty. So a column that is empty in one row is `null` there, and one that no row has is missing, with a note.
- Every value comes as a text, as Workday writes it: a yes is `"1"`. A column with rows of its own ("group") is not given.
- **A report can hold anything, also what somebody earns.** The Runtime does not know what a column means, and marks none of them. Make one report for the agents with the columns that they need. List it in the settings of the connection, and agents read no other one, whatever else is shared with the account: `only: { read-report: { report: [lmcneil/Headcount_by_Unit] } }`. The package then names it exactly as it stands in the list. For names in it, let the area [look for names](personal-data.md).

**What to know**

- **Workday finds everybody who has one of the words.** The Runtime keeps those who have all of them: "mia member" gives one Mia, not all of them. Accents and capitals do not matter.
- A number of Workday has 32 signs (the "Workday ID"). The number of an employee is another one, and a report can give both.
- Who leads somebody comes from the unit of the person. Without the right to see units, the manager is missing and a note says so.
- **Workday can say that a change took too long, and has done it all the same** (`S38`). The Runtime treats this as a lost answer, and looks.
- **Starts.** "A business process was begun" and "A business process is finished" ask Workday every five minutes. `process` chooses one kind, such as "Request Time Off" or "Hire". Workday tells nothing by itself, so nothing comes sooner. A part of a larger process, such as the pay of somebody new, is told only when you choose its kind.
- **Not here:** hiring somebody, changing a job or a wage, approving a request, and anything about pay.

## SAP SuccessFactors

```yaml
people:
  kind: app
  settings:
    app: successfactors
    sign_in: { certificate: { client_id: the-api-key, user: NEXGILE_API } }
    fields:
      host: api55.sapsf.eu                        # the API server of your data center
      company: acmeT1                             # the company ID
  secret: { env: SUCCESSFACTORS_KEY }             # the private key and its certificate, one after the other, as PEM
```

**The host is the one of the interface,** and not the one where people sign in. SAP lists the API servers of its data centers ([2215682](https://userapps.support.sap.com/sap/support/knowledge/en/2215682)). The company ID is what people write into the first field when they sign in.

**Signing in.** Only a program signs in here, as one account of your company. SuccessFactors has no page on which a person agrees. An administrator does this in the Admin Center:

1. Make an account for the agents, such as `NEXGILE_API`. Its user name is `user` in the settings.
2. "Manage Permission Roles": give it a role with the permissions from the table below, and say for which people it holds.
3. "Manage OAuth2 Client Applications", "Register Client Application": the certificate goes into the field "X.509 Certificate", as the text between its first and its last line. Bind the application to the account from step 1 alone. The page then shows the API key, which is `client_id`.
4. The private key and the certificate go into the secret of the connection. SAP shows a private key when it makes the certificate itself, and only once.

The Runtime signs a statement (SAML 2.0) with the key, which holds for ten minutes, and gets an access for a day. A certificate cannot be made longer: register a new one before it ends.

| What the agents do | Permission |
| --- | --- |
| Find and read people, and who works for somebody | Employee Export |
| In which department somebody works, and what somebody can be absent with | Employee Central HRIS OData API (read-only) |
| Departments, and who leads one | Employee Central Foundation OData API (read-only) |
| Kinds of absence, what is left, absences, asking for one and taking one back | Time Management Object Permissions |
| Who has to approve something, when it was decided, and the start for that | Manage Workflow Requests |

**Never give the account "Admin access to MDF OData API".** With this permission SuccessFactors asks nobody: whatever the account enters is approved at once. The Runtime cannot see the permission. It sees that an absence was approved although its kind has a workflow, and says so in a note.

**Absences**

- **"Ask for an absence" takes the kind by its code or its name,** such as `VACATION` or "Vacation". "See which absences a person can ask for" lists them. They come from the time type profile in the job of the person. A kind that only an administrator enters is not among them.
- **The rules of your company hold there.** Days without work do not count, the balance has to be enough, and two absences cannot lie on the same day. When SuccessFactors refuses something, the step says it in its words, and nothing was changed.
- **A part of a day:** `dayQuantity: "0.5"`, for a single day. For a kind that is counted in hours, it is the number of hours.
- **A leave, such as parental leave, is not entered here.** It changes the job of the person too. "Find absences" shows it.
- **Taking back works before and after the approval.** For some kinds somebody has to agree first. Until then the absence stands, `state` is still `approved`, and `stateName` says `PENDING_CANCELLATION`. The start tells when it is over.
- **When an answer gets lost,** the Runtime finds the absence by a number of its own, which it has given it. Nobody has to compare days or comments.

**What to know**

- `person` is the user ID, and not the user name. "Find people" gives it. There is no "me", because the connection works as an account of its own.
- **People are found by parts of their names, as they are written:** "müll" finds Müller, and "mull" does not. Somebody who has left is not found, and can still be read by the user ID.
- `unitName` is the department as the profile of the person shows it, and `unit` is its code in the job.
- **The Runtime names each column that it wants of a person.** Without that, SuccessFactors sends everything that the account may see, and that can be the salary and the date of birth.
- **Who has to approve** stands in "Read where an absence stands". Where a group has to, nobody is named, because SuccessFactors does not say who is in it.
- **Starts.** "An absence was entered" and "An absence was approved, refused or taken back" ask every five minutes. When the calendar changes, SuccessFactors works out every absence anew. The Runtime asks when each one was decided, and tells nothing that was only worked out.
- **Not here:** hiring somebody, changing a job or a wage, approving a request, attendances such as a training, and reports.
