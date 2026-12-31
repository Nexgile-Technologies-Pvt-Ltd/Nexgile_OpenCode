import os

import psycopg
from psycopg.rows import dict_row


def query(text, values=()):
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as connection:
        return connection.execute(text, values).fetchall()


def change(text, values=()):
    with psycopg.connect(os.environ["DATABASE_URL"]) as connection:
        return connection.execute(text, values).rowcount
