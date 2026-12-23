000100* AN ACCOUNT, AS EVERY PROGRAM OF THE NIGHT READS IT.             ACCT0010
000200 01  ACCOUNT-RECORD.                                              ACCT0020
000300     05  ACCT-NUMBER        PIC 9(10).                            ACCT0030
000400     05  ACCT-KIND          PIC X.                                ACCT0040
000500         88  ACCT-IS-SAVINGS           VALUE 'S'.                 ACCT0050
000600         88  ACCT-IS-CURRENT           VALUE 'C'.                 ACCT0060
000700     05  ACCT-STATE         PIC X.                                ACCT0070
000800         88  ACCT-IS-BLOCKED           VALUE 'B'.                 ACCT0080
000900     05  ACCT-HOLDER-AGE    PIC 9(3).                             ACCT0090
001000     05  ACCT-BALANCE       PIC S9(9)V99 COMP-3.                  ACCT0100
