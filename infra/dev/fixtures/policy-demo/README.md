# Policy demo

A made-up life insurance company, "Harbour Life". No real company's code: it was written for this repository.

- `cobol/`, `copybooks/`, `jcl/`, `asm/`: the mainframe. Every night `jcl/NIGHTPOL.jcl` takes in the offers of the day
  (`POLNEW01`), looks who did not pay (`PRMDUE02`) and pays claims (`CLMPAY02`); once a month `jcl/MONTHAGT.jcl` pays the
  agents (`AGTCOMM1`). `PRMCALC1` works out premiums, `SURREND1` what a contract is worth, `YEAREND1` the bonus, `CUSTSCR1`
  is the screen of the office.
- `java/`: the portal for customers, built later.
