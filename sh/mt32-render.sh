#!/bin/sh
# mt32-render.sh: render MIDI files to WAV or MP3 through the Munt MT-32
# emulator, offline and faster than realtime (mt32emu-smf2wav), normalised.
#
#   mt32-render.sh [-f wav|mp3] [-o outdir] [-r rate] [-n peak_db] file.mid...
#
#   -f format   wav (default) or mp3 (shineenc -b 160 -j: joint stereo)
#   -o outdir   where the output files go (default: next to each .mid)
#   -r rate     output sample rate in Hz (default: 48000; Munt renders 32000)
#   -n peak_db  normalise the peak to this level ("off" skips it); default -1
#               for wav, -3 for mp3 (the mp3 encoder overshoots by up to ~2 dB,
#               so -1 clips after decoding)
#
# the ROMs come from $MT32_ROM_DIR (default ~/.local/share/mt32-rom-data).
# the mp3 bitrate is $MP3_KBPS (default 160).
# sysex for the iMuse sequencer (manufacturer 7D) is ignored by the emulator
# and prints "Header not intended for this device manufacturer"; that is fine.

OUT= RATE=48000 NORM= FORMAT=wav
ROMS=${MT32_ROM_DIR:-$HOME/.local/share/mt32-rom-data}
KBPS=${MP3_KBPS:-160}

while getopts f:o:r:n: o; do
  case $o in
    f) FORMAT=$OPTARG ;;
    o) OUT=$OPTARG ;;
    r) RATE=$OPTARG ;;
    n) NORM=$OPTARG ;;
    *) exit 2 ;;
  esac
done
shift $((OPTIND - 1))

[ $# -gt 0 ] || { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
case $FORMAT in wav | mp3) ;; *) echo "unknown format $FORMAT (wav, mp3)" >&2; exit 2 ;; esac
command -v mt32emu-smf2wav >/dev/null || PATH=$HOME/.local/bin:$PATH
command -v mt32emu-smf2wav >/dev/null || { echo "mt32emu-smf2wav not found" >&2; exit 1; }
command -v sox >/dev/null || { echo "sox not found" >&2; exit 1; }
[ $FORMAT = mp3 ] && ! command -v shineenc >/dev/null && { echo "shineenc not found" >&2; exit 1; }
[ -n "$NORM" ] || { [ $FORMAT = mp3 ] && NORM=-3 || NORM=-1; }
[ -n "$OUT" ] && mkdir -p "$OUT"

TMP=$(mktemp -d) || exit 1
trap 'rm -rf "$TMP"' EXIT

for f in "$@"; do
  name=$(basename "$f" .mid)
  dest=${OUT:-$(dirname "$f")}/$name.$FORMAT

  mt32emu-smf2wav -f -m "$ROMS" -o "$TMP/raw.wav" "$f" >"$TMP/log" 2>&1 ||
    { echo "$f: render failed" >&2; tail -3 "$TMP/log" >&2; continue; }

  # a sequence the MT-32 renders as silence leaves a bare 44-byte header
  [ "$(wc -c <"$TMP/raw.wav")" -gt 44 ] || { echo "$f: silent, skipped" >&2; continue; }

  # the wav is the final file, or the input of the mp3 encoder
  [ $FORMAT = wav ] && wav=$dest || wav=$TMP/out.wav

  if [ "$NORM" = off ]; then
    sox "$TMP/raw.wav" -b 16 "$wav" rate -h "$RATE"
  else
    sox "$TMP/raw.wav" -b 16 "$wav" rate -h "$RATE" gain -n "$NORM"
  fi || { echo "$f: sox failed" >&2; continue; }

  if [ $FORMAT = mp3 ]; then
    shineenc -b "$KBPS" -j -q "$wav" "$dest" || { echo "$f: shineenc failed" >&2; continue; }
  fi
  echo "$dest"
done
