---
language: fr
---

# Document d'exigences : Rapprochement

## Introduction

Une facture lue est comparée à son bon de commande.

## Exigences

### Exigence 1 : Comparer une facture à son bon de commande

**Récit utilisateur :** En tant que comptable, je veux que chaque facture soit comparée, afin de ne regarder que les autres.

#### Critères d'acceptation

1. QUAND une facture est transmise, le système DOIT chercher un bon de commande du même fournisseur.
2. SI aucun bon de commande ne correspond, ALORS le système DOIT envoyer la facture à l'approbation.
3. SI le montant diffère de plus de 50 euros, ALORS le système DOIT compter les montants comme différents.
