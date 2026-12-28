explode() {
  [ ${#1} -le 1 -a $# -gt 1 ] && explode_1 "$@" || (
    S="$1"; shift; IFS="
"
    [ $# -gt 0 ] && printf '%s\n' "$*" | ${SED-sed} "s|${S//\"/\\\"}|\n|g" ||
      ${SED-sed} "s|${S//\"/\\\"}|\n|g"
  )
}
