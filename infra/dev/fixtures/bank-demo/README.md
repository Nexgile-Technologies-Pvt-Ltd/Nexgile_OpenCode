# Bank demo

A made-up bank. No real bank's code.

The night's work runs on the mainframe as one job, `jcl/NIGHTPAY.jcl`, with three programs: `INTCALC` credits the
interest, `FEECHECK` takes the monthly fee, `STMTPRT` prints the statements (through the procedure `STMTPROC`). The
libraries keep the names their members had: `cobol/FEECHECK` has no ending.

The branch system runs on IBM i: `rpg/LOANRATE.rpgle` works out the rate of a loan, `cl/STRNIGHT.clle` starts it.

What the business decided stands in the code only.
