#!/bin/sh
# Make sure the data directory (often a freshly mounted, root-owned volume on hosting
# platforms) is writable, then run the server as the unprivileged "node" user.
set -e
DATA_DIR="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
