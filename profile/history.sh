# bash only, other login shells read /etc/profile too
[ -n "$BASH_VERSION" ] || return 0

# Configure BASH to append (rather than overwrite the history):
shopt -s histappend

# Attempt to save all lines of a multiple-line command in the same entry
shopt -s cmdhist

# After each command, append to the history file and read only new lines
PROMPT_COMMAND=${PROMPT_COMMAND//"history -a; history -c; history -r"/"history -a; history -n"}
case $PROMPT_COMMAND in
  *"history -a; history -n"*) ;;
  *) PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }history -a; history -n" ;;
esac

HISTFILE=$HOME/.bash_history

[ -f "$HISTFILE" -a ! -s "$HISTFILE" ] && history -r ~/.history

HISTSIZE=262144
HISTFILESIZE=-1

# Do not store a duplicate of the last entered command
HISTCONTROL=ignoredups

#history -w


# not inherited by child processes
export -n PROMPT_COMMAND HISTFILE HISTSIZE HISTFILESIZE
