       IDENTIFICATION DIVISION.
       PROGRAM-ID. POLNEW01.
      * Takes in the offers of the day and makes contracts of them.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT OFFER-FILE  ASSIGN TO OFFERS
                  FILE STATUS IS WS-OFFER-STATUS.
           SELECT POLICY-FILE ASSIGN TO POLICY
                  FILE STATUS IS WS-POLICY-STATUS.
           SELECT REFUSED-FILE ASSIGN TO REFUSED.
       DATA DIVISION.
       FILE SECTION.
       FD  OFFER-FILE.
       01  OFFER-LINE                  PIC X(120).
       FD  POLICY-FILE.
       01  POLICY-LINE                 PIC X(120).
       FD  REFUSED-FILE.
       01  REFUSED-LINE                PIC X(160).
       WORKING-STORAGE SECTION.
           COPY POLREC.
           COPY POLCODES.
           COPY ERRAREA.
       01  WS-OFFER-STATUS             PIC XX.
       01  WS-POLICY-STATUS            PIC XX.
       01  WS-END-OF-OFFERS            PIC X VALUE 'N'.
       01  WS-READ                     PIC 9(7) VALUE ZERO.
       01  WS-WRITTEN                  PIC 9(7) VALUE ZERO.
       01  WS-TODAY                    PIC 9(8).
       01  WS-AGE                      PIC 999.
       01  WS-REASON                   PIC X(40).
       01  WS-GUARDIANS                PIC 9.
       01  WS-HEALTH-FORM              PIC X.
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 1000-OPEN-FILES
           PERFORM 1100-READ-OFFER
           PERFORM 2000-ONE-OFFER UNTIL WS-END-OF-OFFERS = 'Y'
           PERFORM 9000-CLOSE-FILES
           STOP RUN.
       1000-OPEN-FILES.
           OPEN INPUT OFFER-FILE
           IF WS-OFFER-STATUS NOT = '00'
              MOVE '1000-OPEN-FILES' TO ERR-PARAGRAPH
              MOVE WS-OFFER-STATUS TO ERR-FILE-STATUS
              PERFORM 9900-ABEND
           END-IF
           OPEN OUTPUT POLICY-FILE REFUSED-FILE
           ACCEPT WS-TODAY FROM DATE YYYYMMDD.
       1100-READ-OFFER.
           READ OFFER-FILE INTO POLICY-RECORD
              AT END MOVE 'Y' TO WS-END-OF-OFFERS
              NOT AT END ADD 1 TO WS-READ
           END-READ.
       2000-ONE-OFFER.
           MOVE SPACES TO WS-REASON
           PERFORM 2100-CHECK-AGE
           PERFORM 2200-CHECK-GUARDIANS
           PERFORM 2300-CHECK-SUM
           PERFORM 2400-CHECK-HEALTH
           IF WS-REASON = SPACES
              PERFORM 2500-SET-DATES
              PERFORM 3000-WRITE-POLICY
           ELSE
              PERFORM 3100-WRITE-REFUSED
           END-IF
           PERFORM 1100-READ-OFFER.
      * Nobody is insured below 16 or above 65.
       2100-CHECK-AGE.
           CALL 'DATEDIFF' USING POL-BIRTH-DATE WS-TODAY WS-AGE
           IF WS-AGE < 16
              MOVE 'TOO YOUNG' TO WS-REASON
           END-IF
           IF WS-AGE > 65
              MOVE 'TOO OLD FOR A NEW CONTRACT' TO WS-REASON
           END-IF.
       2200-CHECK-GUARDIANS.
           IF WS-AGE < 18 AND WS-GUARDIANS < 2
              MOVE 'BOTH PARENTS HAVE TO SIGN' TO WS-REASON
           END-IF.
       2300-CHECK-SUM.
           IF POL-SUM-INSURED < 5000 OR POL-SUM-INSURED > 500000
              MOVE 'SUM OUTSIDE 5000 TO 500000' TO WS-REASON
           END-IF.
      * technical, do not document
       2400-CHECK-HEALTH.
           IF (POL-SUM-INSURED > 150000 OR WS-AGE > 50)
              AND WS-HEALTH-FORM NOT = 'Y'
              MOVE 'HEALTH FORM IS MISSING' TO WS-REASON
           END-IF.
      * A contract starts on the first of the next month.
       2500-SET-DATES.
           MOVE WS-TODAY TO POL-START-DATE
           ADD 100 TO POL-START-DATE
           MOVE 01 TO POL-START-DATE(7:2)
           IF POL-START-DATE(5:2) > 12
              SUBTRACT 1200 FROM POL-START-DATE
              ADD 10000 TO POL-START-DATE
           END-IF
           MOVE POL-START-DATE TO POL-PAID-UNTIL
           MOVE 'F' TO POL-STATE.
       3000-WRITE-POLICY.
           WRITE POLICY-LINE FROM POLICY-RECORD
           IF WS-POLICY-STATUS NOT = '00'
              MOVE '3000-WRITE-POLICY' TO ERR-PARAGRAPH
              PERFORM 9900-ABEND
           END-IF
           ADD 1 TO WS-WRITTEN.
       3100-WRITE-REFUSED.
           STRING POLICY-RECORD DELIMITED BY SIZE
                  WS-REASON     DELIMITED BY SIZE
                  INTO REFUSED-LINE
           WRITE REFUSED-LINE.
       9000-CLOSE-FILES.
           CLOSE OFFER-FILE POLICY-FILE REFUSED-FILE
           DISPLAY 'POLNEW01 READ ' WS-READ ' WRITTEN ' WS-WRITTEN.
       9900-ABEND.
           MOVE 'POLNEW01' TO ERR-PROGRAM
           CALL 'ERRLOG' USING ERROR-AREA
           MOVE 16 TO RETURN-CODE
           STOP RUN.
