#!/bin/bash
# usage: ren.sh [-x]   (default dry run)
cd /mnt/data/Videos/Mayday || exit 1
declare -A T
while read -r _ _ se rest; do
  id=${rest##*v=}; title=${rest%%  https*}
  T[$id]="$se $title"
done < <(sed -E 's/^yt +[0-9]+min +//; s/^/yt 0 /' ~/mayday.list)
for f in *; do
  case $f in *.webm|*.mkv|*.mp4) ;; *) continue;; esac
  case $f in *.f[0-9][0-9][0-9].*|*.temp.*) echo "SKIP fragment: $f"; continue;; esac
  id=$(sed -nE 's/.*\[([A-Za-z0-9_-]{11})\]\.[a-z0-9]+$/\1/p' <<<"$f")
  [ -n "$id" ] && [ -n "${T[$id]}" ] || { echo "NOMATCH: $f"; continue; }
  se=${T[$id]%% *}; title=${T[$id]#* }; title=${title//\//⧸}
  new="Mayday - $se - $title.${f##*.}"
  if [ "$1" = -x ]; then mv -n -- "$f" "$new"; else echo "$f -> $new"; fi
done
