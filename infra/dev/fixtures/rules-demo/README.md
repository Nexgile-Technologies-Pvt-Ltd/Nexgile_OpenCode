# Shop rules

A made-up shop that keeps its rules outside its code. No line is from a real company.

- `processes/`: how an order is approved (`order-approval.bpmn`), and what the shop and a supplier do together, two
  processes in one file whose ending is `.xml`. `old-approval.bpmn` was cut when it was saved: it is damaged on purpose.
- `decisions/discount.dmn`: the discount of an order, a table of 12 rows.
- `service/`: a Java service that starts the process and asks for the decision, with rules of Drools (`surcharge.drl`)
  and a decision table of Drools in Excel (`Returns.xlsx`).
- `imported/partner.bpmn`: a file from outside that names other files to read. Nothing ever reads them.
