       IDENTIFICATION DIVISION.
       PROGRAM-ID. PRMCALC1.
      * Works out the premium of a contract. Called by others.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-RATES.
           05  WS-RATE-YOUNG           PIC V9(4) VALUE .0021.
           05  WS-RATE-MIDDLE          PIC V9(4) VALUE .0038.
           05  WS-RATE-OLD             PIC V9(4) VALUE .0086.
           05  WS-SMOKER-SURCHARGE     PIC V99   VALUE .35.
           05  WS-TAX-RATE             PIC V99   VALUE .19.
           05  WS-LEAST-PREMIUM        PIC 9V99  VALUE 5.00.
       01  WS-RATE                     PIC V9(4).
       01  WS-YEARLY                   PIC S9(7)V9(4) COMP-3.
       01  WS-INSTALMENTS              PIC 99.
       01  WS-TRACE                    PIC X VALUE 'N'.
       LINKAGE SECTION.
           COPY POLREC.
       01  LK-AGE                      PIC 999.
       PROCEDURE DIVISION USING POLICY-RECORD LK-AGE.
       0000-MAIN.
           PERFORM 0100-START
           PERFORM 1000-RATE-BY-AGE
           PERFORM 2000-YEARLY-PREMIUM
           PERFORM 2100-SMOKER
           PERFORM 2200-LARGE-SUM
           PERFORM 3000-INSTALMENTS
           PERFORM 3100-LEAST-PREMIUM
           PERFORM 4000-ADD-TAX
           PERFORM 9000-TRACE
           GOBACK.
       0100-START.
           INITIALIZE WS-YEARLY WS-INSTALMENTS WS-RATE.
      * From 1 January 2019 on people below 30 have a rate of their own.
       1000-RATE-BY-AGE.
           EVALUATE TRUE
              WHEN LK-AGE < 30 AND POL-START-DATE >= 20190101
                 MOVE WS-RATE-YOUNG TO WS-RATE
              WHEN LK-AGE < 50
                 MOVE WS-RATE-MIDDLE TO WS-RATE
              WHEN OTHER
                 MOVE WS-RATE-OLD TO WS-RATE
           END-EVALUATE.
       2000-YEARLY-PREMIUM.
           COMPUTE WS-YEARLY = POL-SUM-INSURED * WS-RATE.
       2100-SMOKER.
           IF POL-SMOKER = 'Y'
              COMPUTE WS-YEARLY = WS-YEARLY * (1 + WS-SMOKER-SURCHARGE)
           END-IF.
      * 5 percent less from a sum of 100,000 on.
       2200-LARGE-SUM.
           IF POL-SUM-INSURED >= 100000
              COMPUTE WS-YEARLY = WS-YEARLY * 0.95
           END-IF.
      * Who pays by the month pays 4 percent more than once a year.
       3000-INSTALMENTS.
           EVALUATE POL-PAYS-EVERY
              WHEN 'M'
                 MOVE 12 TO WS-INSTALMENTS
                 COMPUTE WS-YEARLY = WS-YEARLY * 1.04
              WHEN 'Q'
                 MOVE 4 TO WS-INSTALMENTS
                 COMPUTE WS-YEARLY = WS-YEARLY * 1.02
              WHEN OTHER
                 MOVE 1 TO WS-INSTALMENTS
           END-EVALUATE
           COMPUTE POL-PREMIUM ROUNDED = WS-YEARLY / WS-INSTALMENTS.
       3100-LEAST-PREMIUM.
           IF POL-PREMIUM < WS-LEAST-PREMIUM
              MOVE WS-LEAST-PREMIUM TO POL-PREMIUM
           END-IF.
       4000-ADD-TAX.
           COMPUTE POL-PREMIUM ROUNDED =
                   POL-PREMIUM * (1 + WS-TAX-RATE).
       9000-TRACE.
           IF WS-TRACE = 'Y'
              DISPLAY 'PRMCALC1 ' POL-NUMBER ' ' POL-PREMIUM
           END-IF.
