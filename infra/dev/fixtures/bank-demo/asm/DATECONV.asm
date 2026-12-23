* TURNS A DATE OF THE FORM DDMMYY INTO THE DAY OF THE YEAR.             DATE0010
DATECONV CSECT                                                          DATE0020
         ENTRY DAYOFYR                                                  DATE0030
         STM   14,12,12(13)                                             DATE0040
         BALR  12,0                                                     DATE0050
         USING *,12                                                     DATE0060
         B     DAYOFYR                                                  DATE0070
DAYOFYR  DS    0H                                                       DATE0080
         LA    3,MONTHTAB                                               DATE0090
NEXTMON  EQU   *                                                        DATE0100
         AH    4,0(3)                                                   DATE0110
         LA    3,2(3)                                                   DATE0120
         BCT   5,NEXTMON                                                DATE0130
LEAPDAY  CLI   YEARFLAG,C'L'                                            DATE0140
         BNE   RETURN                                                   DATE0150
         LA    4,1(4)                                                   DATE0160
RETURN   LM    14,12,12(13)                                             DATE0170
         BR    14                                                       DATE0180
MONTHTAB DC    H'31,28,31,30,31,30,31,31,30,31,30,31'                   DATE0190
YEARFLAG DC    C' '                                                     DATE0200
         END   DATECONV                                                 DATE0210
