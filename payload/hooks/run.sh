#!/bin/sh
# Lanza guard.js en Linux y macOS. Claude Code abierto desde el escritorio no carga el perfil del
# shell: con nvm, fnm, volta o Homebrew, node no está en su PATH y los hooks no correrían.
dir=$(dirname "$0")
node_bin=$(command -v node 2>/dev/null)
if [ -z "$node_bin" ] && [ -r "$dir/node-path" ]; then
  node_bin=$(cat "$dir/node-path") # el node con el que se instaló
fi
if [ ! -x "$node_bin" ]; then
  for c in "$HOME/.volta/bin/node" "$HOME/.local/share/fnm/aliases/default/bin/node" \
    "$HOME/Library/Application Support/fnm/aliases/default/bin/node" "$HOME/.asdf/shims/node" \
    "$HOME/.local/share/mise/shims/node" "$HOME"/.nvm/versions/node/*/bin/node \
    /opt/homebrew/bin/node /usr/local/bin/node /home/linuxbrew/.linuxbrew/bin/node /usr/bin/node; do
    if [ -x "$c" ]; then node_bin=$c; fi
  done
fi
if [ ! -x "$node_bin" ]; then
  echo "gated-dev-crew: no encuentro node; los controles no corren. Reinstalar con: node install.js" >&2
  exit 1 # error visible, no bloquea
fi
exec "$node_bin" "$dir/guard.js" "$@"
