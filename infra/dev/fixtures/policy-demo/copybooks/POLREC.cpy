      * One contract, as every program reads it.
       01  POLICY-RECORD.
           05  POL-NUMBER              PIC X(10).
           05  POL-CUSTOMER            PIC X(8).
           05  POL-BIRTH-DATE          PIC 9(8).
           05  POL-START-DATE          PIC 9(8).
           05  POL-END-DATE            PIC 9(8).
           05  POL-PAID-UNTIL          PIC 9(8).
           05  POL-SUM-INSURED         PIC S9(9)V99 COMP-3.
           05  POL-PREMIUM             PIC S9(7)V99 COMP-3.
           05  POL-LOAN                PIC S9(9)V99 COMP-3.
           05  POL-SAVED               PIC S9(9)V99 COMP-3.
           05  POL-PAYS-EVERY          PIC X.
           05  POL-SMOKER              PIC X.
           05  POL-STATE               PIC X.
           05  POL-REMINDERS           PIC 9.
           05  POL-AGENT               PIC X(6).
           05  FILLER                  PIC X(20).
