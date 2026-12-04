#!/bin/sh
# The PITCH latency study (docs/architecture.md § Latency): realtime Signalsmith Stretch
# configurations against the offline pitch reference, on a synthesized chord and drum loop.
# results.txt next to this script is the run the latency was chosen from. A rerun writes
# results.txt, results.tsv and the WAVs of the candidates named in the optional argument
# (for example "presetDefault,B2048/512") to $OUT, a temporary folder by default.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
TP="$HERE/../../third_party"
OUT="${OUT:-${TMPDIR:-/tmp}/dicefx-pitch-study}"
mkdir -p "$OUT/wav"
clang++ -std=c++20 -O2 -DSIGNALSMITH_USE_ACCELERATE -DACCELERATE_NEW_LAPACK \
  -I "$TP/signalsmith-stretch/include" -I "$TP/signalsmith-linear/include" \
  "$HERE/pitch_study.cpp" -framework Accelerate -o "$OUT/pitch_study"
"$OUT/pitch_study" "$OUT" "$1"
echo "results in $OUT"
