"""The day until which a claim is answered: 14 days after it came."""
import sys
from datetime import date, timedelta

print(date.fromisoformat(sys.argv[1]) + timedelta(days=14))
