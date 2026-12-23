       IDENTIFICATION DIVISION.
       PROGRAM-ID. ZUSCHLAG.
      * Rechnet nachts den Zuschlag jeder offenen Bestellung aus.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  KUNDENSATZ.
           05  KUNDNR          PIC 9(8).
           05  SPKZ            PIC X.
       01  BESTELLSATZ.
           05  BESTNR          PIC 9(10).
           05  BEST-KUNDNR     PIC 9(8).
           05  BESTELLWERT     PIC 9(7)V99.
           05  ZUSCHLAG        PIC 9(3)V99.
       PROCEDURE DIVISION.
       BERECHNE-ZUSCHLAG.
           PERFORM LIES-KUNDE.
           IF BESTELLWERT < 50.00
               MOVE 4.90 TO ZUSCHLAG
           ELSE
               MOVE 0 TO ZUSCHLAG
           END-IF.
           IF SPKZ = 'J'
               MOVE 0 TO ZUSCHLAG
           END-IF.
           PERFORM SCHREIBE-BESTELLUNG.
       LIES-KUNDE.
           MOVE BEST-KUNDNR TO KUNDNR.
           EXEC SQL
               SELECT SPKZ INTO :SPKZ FROM KUNDE WHERE KUNDNR = :KUNDNR
           END-EXEC.
       SCHREIBE-BESTELLUNG.
           EXEC SQL
               UPDATE BESTELLUNG SET ZUSCHLAG = :ZUSCHLAG WHERE BESTNR = :BESTNR
           END-EXEC.
