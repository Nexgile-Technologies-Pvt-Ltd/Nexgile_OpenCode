      * What the letters in a contract mean.
       01  POLICY-CODES.
           05  WS-STATE                PIC X.
               88  ST-OFFER            VALUE 'O'.
               88  ST-IN-FORCE         VALUE 'F'.
               88  ST-REMINDED         VALUE 'R'.
               88  ST-LAPSED           VALUE 'L'.
               88  ST-CLAIMED          VALUE 'C'.
               88  ST-GIVEN-BACK       VALUE 'G'.
               88  ST-MAY-BE-CHANGED   VALUE 'O' 'F' 'R'.
           05  WS-PAYS                 PIC X.
               88  PAYS-MONTHLY        VALUE 'M'.
               88  PAYS-QUARTERLY      VALUE 'Q'.
               88  PAYS-YEARLY         VALUE 'Y'.
