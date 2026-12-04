#!/bin/bash
# Convert every renamed "Mayday - SxxExx - *" file that is not .mp4, or is
# an .mp4 of 200 MiB or more, to h264/aac mp4 using any2x264.sh.
#
# usage: convert-mayday.sh [-x] [-r] [-- any2x264 options...]
#   (default)  dry run: list what would be converted
#   -x         really convert
#   -r         remove the source file after a successful conversion
#              (an .mp4 source is only replaced if the result is smaller)
#
# Every result is kept below 200 MiB (target size 190M, see TARGET).
#
# Output goes to .converted/ first and is moved into place on success, so a
# failed run never touches the original. Files still downloading (.part,
# .ytdl, .fNNN fragments, names not yet renamed) are never selected.
LIMIT=$((200 * 1024 * 1024))
TARGET=190M
cd "$(dirname "$0")" || exit 1
RUN=false REMOVE=false
while [ $# -gt 0 ]; do
  case $1 in -x) RUN=true ;; -r) REMOVE=true ;; --) shift; break ;; *) break ;; esac
  shift
done
mkdir -p .converted
for f in Mayday\ -\ S[0-9][0-9]E[0-9][0-9]\ -\ *; do
  [ -f "$f" ] || continue
  case $f in
    *.part|*.ytdl|*.temp.*|*.out.mp4|*.f[0-9][0-9][0-9].*) continue ;;
    *.webm|*.mkv|*.mp4|*.avi|*.mov|*.flv|*.ts|*.m4v) ;;
    *) continue ;;
  esac
  size=$(stat -c %s -- "$f")
  case $f in
    *.mp4) [ "$size" -ge "$LIMIT" ] || continue; why="mp4 >= 200M" ;;
    *) why="not mp4" ;;
  esac

  # Check video height and add -R <width>x480 if height >= 720
  RES_ARGS=""
  height=$(mediainfo "$f" 2>/dev/null | sed -n '/^Video/,/^$/ { /Height\s*:/ { s/.*: *//; s/ pixels.*//; p; q } }' | tr -d ' ')
  width=$(mediainfo "$f" 2>/dev/null | sed -n '/^Video/,/^$/ { /Width\s*:/ { s/.*: *//; s/ pixels.*//; p; q } }' | tr -d ' ')
  if [ -n "$height" ] && [ "$height" -ge 720 ] 2>/dev/null; then
    # Calculate width for 480 height maintaining aspect ratio, rounded to even
    new_width=$(echo "((480 * $width / $height) + 1) / 2 * 2" | bc)
    RES_ARGS="-R ${new_width}x480"
    echo "  video height ${height} >= 720, will resize to ${new_width}x480"
  fi

  if ! $RUN; then echo "would convert ($why, $((size / 1048576))M): $f"; continue; fi
  echo "== $f ($why)"
  out=".converted/${f%.*}.mp4"
  rm -f -- "$out" ".converted/${f%.*}.out.mp4"
  # sources >= LIMIT are encoded for a fixed size (-S) right away, smaller
  # ones with the default CRF; a result that still lands >= LIMIT is redone
  # at a smaller target size
  ok=false
  if [ "$size" -ge "$LIMIT" ]; then tries="$TARGET 170M"; else tries="crf $TARGET 170M"; fi
  for t in $tries; do
    rm -f -- "$out" ".converted/${f%.*}.out.mp4"
    if [ "$t" = crf ]; then sz=(); else sz=(-S "$t"); echo "target size $t"; fi
    any2x264.sh -d .converted "${sz[@]}" $RES_ARGS "$@" "$f" </dev/null && [ -s "$out" ] || break
    [ "$(stat -c %s -- "$out")" -lt "$LIMIT" ] && { ok=true; break; }
    echo "result >= 200M, retrying with a smaller target"
  done
  if $ok; then
    new=$(stat -c %s -- "$out")
    case $f in
      *.mp4) if [ "$new" -lt "$size" ]; then mv -f -- "$out" "$f"
             else echo "kept original (result $((new / 1048576))M not smaller)"; rm -f -- "$out"; fi ;;
      *) mv -f -- "$out" "${f%.*}.mp4"; $REMOVE && rm -vf -- "$f" ;;
    esac
  else
    echo "FAILED: $f" >&2
  fi
done
rmdir .converted 2>/dev/null
