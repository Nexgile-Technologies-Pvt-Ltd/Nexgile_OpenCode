       IDENTIFICATION DIVISION.
       PROGRAM-ID. SURREND1.
      * What a customer gets who gives the contract back, and what
      * can be lent on it.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-MONTHS                   PIC S9(5) COMP.
       01  WS-VALUE                    PIC S9(9)V99 COMP-3.
       01  WS-MOST                     PIC S9(9)V99 COMP-3.
       LINKAGE SECTION.
           COPY POLREC.
       01  LK-REQUEST.
           05  LK-WHAT                 PIC X.
               88  LK-GIVE-BACK        VALUE 'G'.
               88  LK-PART             VALUE 'P'.
               88  LK-LOAN             VALUE 'L'.
           05  LK-TODAY                PIC 9(8).
           05  LK-AMOUNT               PIC S9(9)V99 COMP-3.
           05  LK-ANSWER               PIC X(30).
       PROCEDURE DIVISION USING POLICY-RECORD LK-REQUEST.
       0000-MAIN.
           MOVE SPACES TO LK-ANSWER
           PERFORM 1000-VALUE
           EVALUATE TRUE
              WHEN LK-GIVE-BACK PERFORM 2000-GIVE-BACK
              WHEN LK-PART      PERFORM 2100-PART
              WHEN LK-LOAN      PERFORM 3000-LOAN
              WHEN OTHER        PERFORM 9000-UNKNOWN-REQUEST
           END-EVALUATE
           GOBACK.
      * Nothing in the first two years. Then 5 percent less, and
      * after ten years all of it.
       1000-VALUE.
           CALL 'DATEMON' USING POL-START-DATE LK-TODAY WS-MONTHS
           EVALUATE TRUE
              WHEN WS-MONTHS < 24
                 MOVE ZERO TO WS-VALUE
              WHEN WS-MONTHS < 120
                 COMPUTE WS-VALUE ROUNDED = POL-SAVED * 0.95
              WHEN OTHER
                 MOVE POL-SAVED TO WS-VALUE
           END-EVALUATE.
       2000-GIVE-BACK.
           IF WS-VALUE = ZERO
              MOVE 'NO VALUE YET' TO LK-ANSWER
           ELSE
              COMPUTE LK-AMOUNT = WS-VALUE - POL-LOAN
              MOVE 'G' TO POL-STATE
              MOVE LK-TODAY TO POL-END-DATE
           END-IF.
       2100-PART.
           IF WS-VALUE - LK-AMOUNT < 500
              MOVE '500 HAVE TO STAY' TO LK-ANSWER
           ELSE
              SUBTRACT LK-AMOUNT FROM POL-SAVED
              PERFORM 2150-SMALLER-SUM
           END-IF.
       2150-SMALLER-SUM.
           SUBTRACT LK-AMOUNT FROM POL-SUM-INSURED
           IF POL-SUM-INSURED < 5000
              MOVE 5000 TO POL-SUM-INSURED
           END-IF.
      * At most 80 percent of what the contract is worth today.
       3000-LOAN.
           COMPUTE WS-MOST ROUNDED = WS-VALUE * 0.80
           IF POL-LOAN + LK-AMOUNT > WS-MOST
              MOVE 'MORE THAN CAN BE LENT' TO LK-ANSWER
           ELSE
              ADD LK-AMOUNT TO POL-LOAN
              PERFORM 3100-LOAN-INTEREST
           END-IF.
       3100-LOAN-INTEREST.
           COMPUTE POL-LOAN ROUNDED = POL-LOAN * 1.06.
       9000-UNKNOWN-REQUEST.
           DISPLAY 'SURREND1 UNKNOWN REQUEST ' LK-WHAT
           MOVE 8 TO RETURN-CODE.
