000100 IDENTIFICATION DIVISION.                                         INTC0010
000200 PROGRAM-ID. INTCALC.                                             INTC0020
000300* CREDITS THE INTEREST OF THE NIGHT TO EVERY SAVINGS ACCOUNT.     INTC0030
000400* STEP 1 OF JOB NIGHTPAY.                                         INTC0040
000500 ENVIRONMENT DIVISION.                                            INTC0050
000600 INPUT-OUTPUT SECTION.                                            INTC0060
000700 FILE-CONTROL.                                                    INTC0070
000800     SELECT ACCOUNTS ASSIGN TO ACCTIN.                            INTC0080
000900     SELECT NEWACCTS ASSIGN TO ACCTOUT.                           INTC0090
001000 DATA DIVISION.                                                   INTC0100
001100 FILE SECTION.                                                    INTC0110
001200 FD  ACCOUNTS.                                                    INTC0120
001300     COPY ACCTREC.                                                INTC0130
001400 FD  NEWACCTS.                                                    INTC0140
001500 01  NEW-ACCOUNT            PIC X(80).                            INTC0150
001600 WORKING-STORAGE SECTION.                                         INTC0160
001700 01  WS-SWITCHES.                                                 INTC0170
001800     05  WS-EOF             PIC X      VALUE 'N'.                 INTC0180
001900         88  END-OF-ACCOUNTS           VALUE 'Y'.                 INTC0190
002000 01  WS-RATES.                                                    INTC0200
002100     05  WS-BASE-RATE       PIC V9(5)  VALUE .01250.              INTC0210
002200     05  WS-BONUS-RATE      PIC V9(5)  VALUE .00250.              INTC0220
002300     05  WS-RATE            PIC V9(5).                            INTC0230
002400 01  WS-INTEREST            PIC S9(7)V99 COMP-3.                  INTC0240
002500 PROCEDURE DIVISION.                                              INTC0250
002600 0000-MAIN SECTION.                                               INTC0260
002700 0100-START.                                                      INTC0270
002800     OPEN INPUT ACCOUNTS OUTPUT NEWACCTS.                         INTC0280
002900     PERFORM 1000-READ-ACCOUNT.                                   INTC0290
003000     PERFORM 2000-ONE-ACCOUNT UNTIL END-OF-ACCOUNTS.              INTC0300
003100     CLOSE ACCOUNTS NEWACCTS.                                     INTC0310
003200     GOBACK.                                                      INTC0320
003300 1000-READ-ACCOUNT.                                               INTC0330
003400     READ ACCOUNTS                                                INTC0340
003500         AT END MOVE 'Y' TO WS-EOF.                               INTC0350
003600 2000-ONE-ACCOUNT.                                                INTC0360
003700     IF ACCT-IS-SAVINGS AND NOT ACCT-IS-BLOCKED                   INTC0370
003800         PERFORM 2100-CALC-INTEREST                               INTC0380
003900     END-IF.                                                      INTC0390
004000     MOVE ACCOUNT-RECORD TO NEW-ACCOUNT.                          INTC0400
004100     WRITE NEW-ACCOUNT.                                           INTC0410
004200     PERFORM 1000-READ-ACCOUNT.                                   INTC0420
004300 2100-CALC-INTEREST.                                              INTC0430
004400* A BALANCE UNDER 1000.00 EARNS NOTHING.                          INTC0440
004500     IF ACCT-BALANCE < 1000.00                                    INTC0450
004600         MOVE ZERO TO WS-INTEREST                                 INTC0460
004700     ELSE                                                         INTC0470
004800         MOVE WS-BASE-RATE TO WS-RATE                             INTC0480
004900* FROM 50000.00 ON THERE IS A BONUS ON THE RATE.                  INTC0490
005000         IF ACCT-BALANCE NOT < 50000.00                           INTC0500
005100             ADD WS-BONUS-RATE TO WS-RATE                         INTC0510
005200         END-IF                                                   INTC0520
005300         COMPUTE WS-INTEREST ROUNDED =                            INTC0530
005400             ACCT-BALANCE * WS-RATE / 360                         INTC0540
005500     END-IF.                                                      INTC0550
005600     ADD WS-INTEREST TO ACCT-BALANCE.                             INTC0560
