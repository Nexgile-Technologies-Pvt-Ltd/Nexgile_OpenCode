---
inclusion: manual
kind: system-design
scope: service
---
# Search

Search finds items by their title, maker and tags, and ranks the newest first.

## Index

Each item is indexed within a minute of being saved; a deleted item leaves the index at once.
