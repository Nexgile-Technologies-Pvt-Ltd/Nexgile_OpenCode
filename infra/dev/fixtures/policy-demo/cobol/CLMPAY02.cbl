       IDENTIFICATION DIVISION.
       PROGRAM-ID. CLMPAY02.
      * Decides about the claims that were entered, and pays them.
       ENVIRONMENT DIVISION.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
           EXEC SQL INCLUDE SQLCA END-EXEC.
           COPY POLREC.
           COPY ERRAREA.
       01  CLAIM-ROW.
           05  CL-NUMBER               PIC S9(9) COMP.
           05  CL-POLICY               PIC X(10).
           05  CL-DEATH-DATE           PIC 9(8).
           05  CL-REPORTED             PIC 9(8).
           05  CL-CAUSE                PIC X(2).
           05  CL-CERTIFICATE          PIC X.
           05  CL-APPROVED-BY          PIC X(8).
           05  CL-SECOND-APPROVAL      PIC X(8).
       01  WS-MONTHS                   PIC S9(5) COMP.
       01  WS-DAYS                     PIC S9(5) COMP.
       01  WS-AMOUNT                   PIC S9(9)V99 COMP-3.
       01  WS-INTEREST                 PIC S9(7)V99 COMP-3.
       01  WS-DECISION                 PIC X(20).
       01  WS-TODAY                    PIC 9(8).
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 1000-OPEN-CURSOR
           PERFORM 1100-FETCH-CLAIM
           PERFORM 2000-ONE-CLAIM UNTIL SQLCODE = 100
           PERFORM 9000-CLOSE-CURSOR
           GOBACK.
       1000-OPEN-CURSOR.
           ACCEPT WS-TODAY FROM DATE YYYYMMDD
           EXEC SQL DECLARE CLAIMS CURSOR FOR
              SELECT * FROM CLAIM WHERE STATE = 'NEW'
           END-EXEC
           EXEC SQL OPEN CLAIMS END-EXEC
           PERFORM 9500-CHECK-SQL.
       1100-FETCH-CLAIM.
           EXEC SQL FETCH CLAIMS INTO :CLAIM-ROW END-EXEC
           IF SQLCODE NOT = 100
              PERFORM 9500-CHECK-SQL
           END-IF.
       2000-ONE-CLAIM.
           MOVE SPACES TO WS-DECISION
           PERFORM 2050-READ-POLICY
           PERFORM 2100-REPORTED-IN-TIME
           PERFORM 2200-WAITING-PERIOD
           PERFORM 2300-PAPERS
           IF WS-DECISION = SPACES
              PERFORM 3000-AMOUNT
              PERFORM 3100-INTEREST
              PERFORM 3200-TWO-SIGNATURES
           END-IF
           PERFORM 4000-KEEP-DECISION
           PERFORM 1100-FETCH-CLAIM.
       2050-READ-POLICY.
           EXEC SQL SELECT * INTO :POLICY-RECORD FROM POLICY
              WHERE NUMBER = :CL-POLICY
           END-EXEC
           PERFORM 9500-CHECK-SQL.
      * A claim is reported within 90 days after the death.
       2100-REPORTED-IN-TIME.
           CALL 'DATEDAYS' USING CL-DEATH-DATE CL-REPORTED WS-DAYS
           IF WS-DAYS > 90
              MOVE 'REPORTED TOO LATE' TO WS-DECISION
           END-IF.
       2200-WAITING-PERIOD.
           CALL 'DATEMON' USING POL-START-DATE CL-DEATH-DATE WS-MONTHS
           IF CL-CAUSE = 'SU' AND WS-MONTHS < 36
              MOVE 'WAITING PERIOD' TO WS-DECISION
           END-IF
           IF CL-CAUSE = 'WA'
              MOVE 'NOT INSURED' TO WS-DECISION
           END-IF.
       2300-PAPERS.
           IF CL-CERTIFICATE NOT = 'Y'
              MOVE 'CERTIFICATE MISSING' TO WS-DECISION
           END-IF.
      * What the customer still owes is taken off.
       3000-AMOUNT.
           MOVE POL-SUM-INSURED TO WS-AMOUNT
           SUBTRACT POL-LOAN FROM WS-AMOUNT
           IF POL-PAID-UNTIL < CL-DEATH-DATE
              SUBTRACT POL-PREMIUM FROM WS-AMOUNT
           END-IF.
      * We pay 3 percent a year once 30 days have gone by.
       3100-INTEREST.
           MOVE ZERO TO WS-INTEREST
           CALL 'DATEDAYS' USING CL-REPORTED WS-TODAY WS-DAYS
           IF WS-DAYS > 30
              COMPUTE WS-INTEREST ROUNDED =
                 WS-AMOUNT * 0.03 * (WS-DAYS - 30) / 365
              ADD WS-INTEREST TO WS-AMOUNT
           END-IF.
       3200-TWO-SIGNATURES.
           IF WS-AMOUNT > 10000 AND
             (CL-SECOND-APPROVAL = SPACES
              OR CL-SECOND-APPROVAL = CL-APPROVED-BY)
              MOVE 'SECOND APPROVAL' TO WS-DECISION
           ELSE
              MOVE 'PAY' TO WS-DECISION
           END-IF.
       4000-KEEP-DECISION.
           EXEC SQL UPDATE CLAIM SET DECISION = :WS-DECISION,
              AMOUNT = :WS-AMOUNT WHERE CURRENT OF CLAIMS
           END-EXEC
           PERFORM 9500-CHECK-SQL.
       9000-CLOSE-CURSOR.
           EXEC SQL CLOSE CLAIMS END-EXEC
           EXEC SQL COMMIT END-EXEC.
       9500-CHECK-SQL.
           IF SQLCODE < 0
              MOVE 'CLMPAY02' TO ERR-PROGRAM
              MOVE SQLERRMC TO ERR-TEXT
              CALL 'ERRLOG' USING ERROR-AREA
              EXEC SQL ROLLBACK END-EXEC
              MOVE 12 TO RETURN-CODE
              STOP RUN
           END-IF.
