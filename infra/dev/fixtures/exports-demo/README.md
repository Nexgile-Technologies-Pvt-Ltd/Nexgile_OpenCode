# Purchasing on three platforms

How a made-up company buys, as its administrators would export it from the platforms where they set it up on screens. No
line is from a real system, and the people who are named as the ones who changed something do not exist.

- `servicenow/sys_remote_update_set_purchasing.xml`: an update set of ServiceNow, with a workflow, a business rule and a
  field that must be filled in, beside layout, labels and translations.
- `power-platform/Purchasing_1_2_0_5.zip`: a solution of Power Platform, with a table, a cloud flow and a business rule.
- `sap/data/`: the contents of two tables of SAP, as abapGit writes them: the tolerances of invoice verification, and a
  table of the company's own.
- `sap/src/zcl_pur_release.clas.abap`: the program that says what the company's own table means.
