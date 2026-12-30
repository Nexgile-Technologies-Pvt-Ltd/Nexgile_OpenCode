# From a text to a table

**The text**

> (1) Purchases up to 500 euros need no approval. (2) Larger ones are approved by the team lead. (3) From 5,000 euros on, finance has to agree as well. (4) Software always goes to IT first.

**The question:** Who has to agree to a purchase? **Inputs:** amount in EUR (with or without tax?), kind (software or something else).

| | Amount (EUR) | Kind | Who agrees | From |
| --- | --- | --- | --- | --- |
| 1 | <= 500 | not software | nobody | (1) |
| 2 | > 500 and < 5,000 | not software | team lead | (2) |
| 3 | >= 5,000 | not software | team lead and finance | (2), (3) |
| 4 | <= 500 | software | IT | (1), (4) |
| 5 | > 500 and < 5,000 | software | IT, then team lead | (2), (4) |
| 6 | >= 5,000 | software | IT, then team lead and finance | (2), (3), (4) |
| 7 | not known | - | a person of purchasing looks at it | not in the text |

**Tried**

| Case | Result |
| --- | --- |
| Chair, 180 | nobody |
| Desk, exactly 500 | nobody |
| Machine, exactly 5,000 | team lead and finance |
| Licence, 49 | IT |
| Something without a price | a person of purchasing |

**To clear up**

- (1) With or without tax? A purchase of 450 without tax is above 500 with it.
- (4) Does IT only look at it, or can it say no? Then line 4 needs a result for a no.
- Nothing is said about several purchases that belong together. Do three orders of 400 on one day count as one?
