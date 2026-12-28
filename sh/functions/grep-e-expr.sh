grep-e-expr()
{
  if [ $# -gt 0 ]; then
    printf '%s\n' "$*"
  else
    cat
  fi | sed 's,[().*?|\\+],\\&,g ; s,\[,\\[,g ; s,\],\\],g' | implode "|" | sed 's,.*,(&),'
}
