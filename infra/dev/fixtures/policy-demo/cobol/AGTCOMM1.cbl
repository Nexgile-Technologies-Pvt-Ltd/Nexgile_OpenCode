       IDENTIFICATION DIVISION.
       PROGRAM-ID. AGTCOMM1.
      * What the agents earned in a month.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SORTED-FILE ASSIGN TO SORTED.
           SELECT WORK-FILE   ASSIGN TO SORTWK.
           SELECT PAY-FILE    ASSIGN TO AGTPAY.
       DATA DIVISION.
       FILE SECTION.
       FD  SORTED-FILE.
       01  SORTED-LINE                 PIC X(120).
       SD  WORK-FILE.
       01  WORK-LINE.
           05  FILLER                  PIC X(94).
           05  WK-AGENT                PIC X(6).
           05  FILLER                  PIC X(20).
       FD  PAY-FILE.
       01  PAY-LINE                    PIC X(40).
       WORKING-STORAGE SECTION.
           COPY POLREC.
       01  WS-END                      PIC X VALUE 'N'.
       01  WS-LAST-AGENT               PIC X(6) VALUE SPACES.
       01  WS-SUM                      PIC S9(7)V99 COMP-3 VALUE ZERO.
       01  WS-MONTHS                   PIC S9(5) COMP.
       01  WS-THIS-MONTH               PIC 9(8).
       01  PAY-OUT.
           05  PO-AGENT                PIC X(6).
           05  PO-SUM                  PIC Z(6)9.99-.
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 0100-SORT-BY-AGENT
           PERFORM 0200-OPEN
           PERFORM 1000-NEXT-LINE
           PERFORM 1500-ONE-LINE UNTIL WS-END = 'Y'
           PERFORM 3000-PAY-AGENT
           PERFORM 9000-CLOSE
           GOBACK.
       0100-SORT-BY-AGENT.
           SORT WORK-FILE ON ASCENDING KEY WK-AGENT
                USING SORTED-FILE GIVING SORTED-FILE.
       0200-OPEN.
           OPEN INPUT SORTED-FILE OUTPUT PAY-FILE
           ACCEPT WS-THIS-MONTH FROM DATE YYYYMMDD.
       1000-NEXT-LINE.
           READ SORTED-FILE INTO POLICY-RECORD
              AT END MOVE 'Y' TO WS-END
           END-READ.
       1500-ONE-LINE.
           IF POL-AGENT NOT = WS-LAST-AGENT
              PERFORM 3000-PAY-AGENT
              MOVE POL-AGENT TO WS-LAST-AGENT
           END-IF
           PERFORM 2000-COMMISSION
           PERFORM 2100-TAKE-BACK
           PERFORM 1000-NEXT-LINE.
      * 40 percent of a premium in the first year, 2 percent later.
       2000-COMMISSION.
           CALL 'DATEMON' USING POL-START-DATE WS-THIS-MONTH WS-MONTHS
           IF POL-STATE = 'F'
              IF WS-MONTHS < 12
                 COMPUTE WS-SUM = WS-SUM + POL-PREMIUM * 0.40
              ELSE
                 COMPUTE WS-SUM = WS-SUM + POL-PREMIUM * 0.02
              END-IF
           END-IF.
       2100-TAKE-BACK.
           IF (POL-STATE = 'L' OR 'G') AND WS-MONTHS < 24
              COMPUTE WS-SUM = WS-SUM
                 - POL-PREMIUM * 0.40 * (24 - WS-MONTHS) / 24
           END-IF.
      * Below 25.00 nothing is paid: it is kept for the next month.
       3000-PAY-AGENT.
           IF WS-LAST-AGENT NOT = SPACES AND WS-SUM >= 25
              MOVE WS-LAST-AGENT TO PO-AGENT
              MOVE WS-SUM TO PO-SUM
              WRITE PAY-LINE FROM PAY-OUT
              MOVE ZERO TO WS-SUM
           END-IF.
       9000-CLOSE.
           CLOSE SORTED-FILE PAY-FILE.
