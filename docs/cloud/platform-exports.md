# Exporting what was set up in ServiceNow, Power Platform and SAP

For the administrator of a platform on which rules were set up on screens: an approval, a check before something is saved,
a field that must be filled in, a tolerance. No program holds such a rule, so nobody finds it in a repository. The
platform can write it to a file. Put that file into a repository of the project, and Nexgile reads it (DBR-9): the code
search finds the rule, and an agent writes it into the requirements with the object it is from as evidence.

| Platform | What to export | The file |
|---|---|---|
| [ServiceNow](#servicenow) | an update set, or a list of records | `sys_remote_update_set_….xml` |
| [Power Platform](#power-platform) (Power Apps, Power Automate, Dynamics 365) | a solution | `<name>_1_2_0_5.zip` |
| [SAP](#sap) | the contents of customizing tables, with abapGit | `data/<table>.tabu.json` |

Nexgile never connects to the platform and changes nothing there. You make the export, and you decide what is in it.

## What becomes of the file

- **It is read in words.** Nobody can read the file itself: an update set wraps XML in XML, and a solution is an archive. The
  code search, the agents and the evidence of a rule all use the same words, one paragraph for each object:

  ```
  # ServiceNow export: update set "Purchasing 4.2", made on 2026-11-03

  ## Mandatory field "Cost center" on Purchase request (u_purchase_request) [custom, sys_dictionary 8ed0db71aa37aa8d24e771fc4b4a92af]
  When: a record of Purchase request (u_purchase_request) is saved
  Then: Cost center (u_cost_center) must be filled in
  ```

- **In the brackets** stand where the object comes from and its table and id in the platform, so that you find it there again.
  `standard` was delivered so, `configured` was delivered and changed by you, `custom` is your own.
- **Layout, labels and translations are no rules.** The first lines of the words count them, and name the tables that are not
  read, so you see what was in the file.
- **What is turned off** is shown with the word for it, and is no rule.

### People are left out

An export names who made and who last changed everything in it. None of that is in the words, and so neither in the search,
nor in what an agent reads, nor in a document. Left out are the fields for it, the records of persons, e-mail addresses, and
named persons who approve something ("a named person" stands there). Groups and roles stay, because a rule needs them.

**The file itself is not changed.** It lies in your repository as you exported it, with these names, and whoever may read the
repository can open it there. **What people wrote freely stays** too: a name in a description, a message or a program is part
of that text. Look for both before you commit the file, if they must not be there. Passwords that the export marks as such
are left out, and what looks like a credential is masked.

## ServiceNow

You need the role `admin`.

1. Collect what belongs together in one update set, or take the ones that you moved to production. An update set holds what was
   changed while it was the current one, not everything that is set up.
2. Open **System Update Sets > Local Update Sets** and the update set. Set its **State** to **Complete**.
3. Under **Related Links** choose **Export to XML**, and save the file.
   ([ServiceNow: Save an update set as a local XML file](https://www.servicenow.com/docs/r/application-development/system-update-sets/t_SaveAnUpdateSetAsAnXMLFile.html))

What was never in an update set can be exported from its list, for example all active business rules: open the list, set the
filter, right-click a column's heading and choose **Export > XML**. An application that ServiceNow keeps in Git (Studio or the
ServiceNow IDE) needs no export: connect that repository. Its files are read in the same way.

Read as rules: business rules, UI policies and data policies, mandatory, read-only, unique and computed fields of the
dictionary, access controls, assignment rules, service levels (SLA), notifications, client scripts, buttons (UI actions),
scheduled jobs, the variables and policies of catalog items, workflows, and flows of Flow Designer with their steps in order.
Script includes and system properties are shown, because other rules use them. Conditions are written as people read them:
`Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty`. Of a program that ServiceNow filled in as an empty frame
nothing is shown.

How flows are stored is not described by ServiceNow. What Nexgile does not find in one, it says at the step.

## Power Platform

You need a role that may export solutions, such as System Administrator or System Customizer.

1. Open [Power Apps](https://make.powerapps.com), choose the environment, then **Solutions**.
2. Put what belongs together into one unmanaged solution, if it is not in one yet: the tables, the flows, the business rules.
3. Select it and choose **Export solution**. Choose **Publish** first, because only published changes are exported.
4. Choose **Unmanaged** and **Export**, and download the `.zip`. Do not unpack it.
   ([Microsoft: Export solutions](https://learn.microsoft.com/power-apps/maker/data-platform/export-solutions))

Export one solution to a file. Its name has the version (`Purchasing_1_2_0_5.zip`); delete the older file in the same commit.

Read as rules: columns that are **Business required**, business rules, cloud flows of Power Automate, and classic workflows and
custom processes. A flow has its trigger, its steps in order, and each decision with where it goes on. Numbers of a choice
are shown with their label. Views, forms, menus and languages are counted only. Not read are canvas apps, plug-ins,
desktop flows, business process flows, security roles, duplicate detection rules and service levels: the words name how many there are.

**Business required** is asked for in an app, not when a program or an import writes the row: the words say so ("is saved in an
app").

## SAP

What people set in SAP's customizing is a row of a table. [abapGit](https://docs.abapgit.org) writes such rows next to your
programs. Its SAP and Salesforce files of other kinds are read already
([code-index.md](code-index.md#sap-and-salesforce-the-rules-in-the-configuration)).

1. Open the repository in abapGit and choose **Advanced > Data Config**.
2. Add each table. Give a condition when only some of its rows matter, such as one company code.
3. Stage and push the new files. abapGit does not keep the choice on its own: it is lost when you leave before that.
   ([abapGit: Data Config](https://docs.abapgit.org/user-guide/reference/data-config.html))

By default abapGit takes only customizing tables of your own (`Z…`, `Y…`, a name space). For SAP's own tables a developer has to
allow them in the user exit `CHANGE_SUPPORTED_DATA_OBJECTS`. When your landscape does not permit that, the rows are not in the
repository, and an agent that needs them asks.

| Table | What its rows are read as |
|---|---|
| `T169G` | tolerances of invoice verification |
| `T100C` | messages that were made an error, a warning or nothing, for everybody or for one user (not for whom) |
| `TVUVF` | fields that a sales document needs |
| `GB931`, `GB901` | the steps of validations, and the formulas that they and substitutions use |
| `T052` | terms of payment |
| `T043T` | limits of the people who post documents, for each group |
| `T16FV` | who has to release an order before whom |

Of every other table the rows are shown, and no rule is made of them: what its fields mean is said by the program that reads
it. An agent looks for that program, and names the row and the program together as the evidence.

**Take tables with settings, never tables with business data or persons.** Fields for who made or changed a row are left out
of the words, but a table of customers is a table of customers.

The files of abapGit do not say on which day they were made. The commit does.

## How large a file may be

The search reads an export of up to 4 MB, an agent up to 5 MB, and of an archive what is in it counts too: at most 3,000 of its
files. Export a large application in parts. What was too large is counted with the
files that are [left out](code-index.md#what-is-left-out).

A file that is damaged (cut off, or with the marks of a merge) is left out as a whole, because the names in it could then not be
told from the rest. The index says so under `unknown_type`; export it again.

## When something changes on the platform

Export again and commit the new file, in place of the old one. Rules are then compared as after every push
([rule-evidence.md](../specs/rule-evidence.md#an-export-of-a-platform)): a rule that still stands in the export follows it, also when
the file has a new name, and one that was changed or taken away is marked at its rule. Between two exports Nexgile does not
know what changed: every rule names the day of the export that it is from.

## What each format holds

Written down from the vendors' documentation and from the formats' own schemas. No export of a customer was used, and the tests use
made-up ones ([`exports-demo`](../../infra/dev/fixtures/exports-demo/README.md)). The comparison with real exports is a
step of [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104).

| | ServiceNow | Power Platform | SAP |
|---|---|---|---|
| Recognised by | `<unload unload_date="…">`, or `<record_update>` with a record and its `action` | `solution.xml` and `customizations.xml` in the archive | `*.tabu.json` |
| Object | one record of a table (`sys_script`, `sys_dictionary` …), with its fields; in an update set inside `sys_update_xml.payload` | `Entity`, `attribute`, `Workflow`, and a file under `Workflows/` for each automation | one row |
| Its id | `sys_id` | the id of the workflow; table and name of a column | the table's key |
| Standard, configured or custom | names with `u_` or `x_`, `sys_scope`, `sys_policy`, and whether it is in the export at all | the prefix of the publisher; `unmodified` of a table | names with `Z`, `Y` or a name space; every row of SAP's tables is configured |
| Condition | encoded queries (`amount>100^ORpriority=1`), and the conditions of programs | in flows the workflow definition language, in business rules XAML | the fields of the table |
| Day of the export | `unload_date` | the time of the files in the archive | none |
| Persons | `sys_created_by`, `sys_updated_by`, `sys_user…`, assignments to users | `OwnerId`, connections, the addresses in an approval | `UNAME`, `AENAM`, `ERNAM` and others |

The readers are in `packages/shared/src/codebase-index/readers/exports/`. They fetch nothing, refuse a file that declares a document
type, and open an archive only up to fixed limits (`readers/packed.ts`).
