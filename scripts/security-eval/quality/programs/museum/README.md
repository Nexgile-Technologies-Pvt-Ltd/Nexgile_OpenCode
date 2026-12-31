# Museum

Django. What the museum has, who lends it and when somebody may come. The nightly work is a table (`Task`) that the staff fills
in: each row holds a name such as `clean_photos` and an hour.

Once a year, after the count of the store rooms, the head of the store starts `python manage.py import_count count.csv`.
