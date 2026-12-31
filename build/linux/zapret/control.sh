#!/bin/sh
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 022

[ "$(id -u)" = 0 ] || exit 1
case "$#:${1-}:${2-}" in
  2:start:*)
    case "$2" in
      ''|*[!a-z0-9-]*) exit 2 ;;
    esac
    [ -f "/opt/LAZEYKA/resources/zapret/profiles/$2.args" ] ||
      [ -f "/var/lib/lazeyka-zapret/profiles/$2.json" ] || exit 2
    ;;
  1:stop:) ;;
  1:lists:|1:game:|1:profile:) ;;
  *) exit 2 ;;
esac

service() {
  /usr/bin/python3 -I /opt/LAZEYKA/resources/zapret/service.py "$1"
}
state=/run/lazeyka-zapret-control
install -d -m 0755 "$state"
exec 9>"$state/lock"
flock -x 9

if [ "$1" = lists ] || [ "$1" = game ] || [ "$1" = profile ]; then
  exec /usr/bin/python3 /opt/LAZEYKA/resources/zapret/user-lists.py "$1"
fi

if [ "$1" = stop ]; then
  service stop
  exit
fi

strategy="$state/strategy"
previous=$(cat "$strategy" 2>/dev/null || true)
if service is-active; then
  [ "$previous" != "$2" ] || exit 0
  service stop
else
  previous=
fi

printf '%s\n' "$2" > "$strategy"
if service start; then
  exit 0
fi
if [ -n "$previous" ]; then
  printf '%s\n' "$previous" > "$strategy"
  service start || true
fi
[ -d /run/systemd/system ] && journalctl --unit=lazeyka-zapret.service --lines=12 --no-pager --output=cat >&2 || true
exit 1
