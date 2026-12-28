* Is this the number of a contract? The last digit is worked out
* from the nine before it; a number that does not fit is refused.
POLCHECK CSECT
         STM   14,12,12(13)
         LR    12,15
         USING POLCHECK,12
         L     2,0(1)
         SR    5,5
         LA    3,9
NEXT     SR    4,4
         IC    4,0(2)
         N     4,=F'15'
         MR    6,3
         AR    5,4
         LA    2,1(2)
         BCT   3,NEXT
         SR    4,4
         D     4,=F'11'
         C     4,=F'10'
         BE    REFUSE
         IC    6,0(2)
         N     6,=F'15'
         CR    4,6
         BNE   REFUSE
         SR    15,15
         B     LEAVE
REFUSE   LA    15,8
LEAVE    L     14,12(13)
         LM    0,12,20(13)
         BR    14
         LTORG
         END
