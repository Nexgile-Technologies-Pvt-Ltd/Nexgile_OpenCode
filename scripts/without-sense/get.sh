#!/usr/bin/env bash
# Loads the open texts from which the model for text without sense learns, into the folder that is given. About 170 MB.
set -euo pipefail
to=${1:?folder}; mkdir -p "$to"; cd "$to"
get() { [ -s "$1" ] || curl -fsSL --retry 4 -o "$1" "$2"; }
# Tatoeba, CC BY 2.0 FR
for l in ara bul cat ces cmn cym dan deu ell eng est fin fra gle heb hin hrv hun ind isl ita jpn kor lit nld nob pes pol por ron rus slk slv spa srp swe tha tur ukr vie; do
  get "$l.tsv.bz2" "https://downloads.tatoeba.org/exports/per_language/$l/${l}_sentences.tsv.bz2"
done
# MASSIVE 1.1, 51 languages, CC BY 4.0
get massive.tar.gz https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz
# CLINC150, CC BY 3.0, and BANKING77, CC BY 4.0
get clinc.json https://raw.githubusercontent.com/clinc/oos-eval/master/data/data_full.json
get banking.csv https://raw.githubusercontent.com/PolyAI-LDN/task-specific-datasets/master/banking_data/train.csv
# GeoNames, CC BY 4.0: names of places in the whole world, and in Great Britain with those of Wales
get cities.zip https://download.geonames.org/export/dump/cities15000.zip
get GB.zip https://download.geonames.org/export/dump/GB.zip
