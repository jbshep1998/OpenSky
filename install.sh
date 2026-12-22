#!/bin/bash
# OpenSky installer — run it from the OpenSky folder:   ./install.sh
# Safe to run again (that's also how you update: git pull && ./install.sh).
#
#   ./install.sh                 install / update, ask a few questions, start OpenSky
#   ./install.sh --yes           no questions (defaults; edit config/opensky.json later)
#   ./install.sh --no-services   install only: don't add the start-at-login services or touch screen blanking
#   ./install.sh --home DIR      where the runtime goes (default ~/.local/share/opensky)
#   ./install.sh --uninstall     stop OpenSky and remove the services (your config/ folder is kept)
#
# What it puts where:
#   <this folder>/config/        YOUR settings and data: opensky.json, secrets.json, on-device calendar + lists
#   ~/.local/share/opensky/      the runtime: Node.js (only if the system's is too old), MagicMirror, Python venv
#   ~/.config/systemd/user/      opensky.service (the screen) + opensky-calendar.service (CalDAV helper)
#   ~/.config/autostart/         opensky.desktop — starts the screen when the desktop starts
#   ~/.local/bin/opensky         the `opensky` command (start / stop / restart / status / logs / update)
set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
ARGS=("$@")
RUNTIME="$HOME/.local/share/opensky"
YES=0; SERVICES=1; UNINSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1 ;;
    --no-services) SERVICES=0 ;;
    --home) RUNTIME="$2"; shift ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n 2,17p "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)"; exit 1 ;;
  esac
  shift
done
[ -t 0 ] || YES=1

MM_VERSION="v2.38.0"
NODE_VERSION="24.22.0"                       # used only when the system's Node is missing or too old
MM="$RUNTIME/MagicMirror"
VENV="$RUNTIME/venv"
UNITS="$HOME/.config/systemd/user"
AUTOSTART="$HOME/.config/autostart/opensky.desktop"
CONFIG="$REPO/config"

say()  { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m⚠ %s\033[0m\n' "$*"; }
die()  { printf '\n\033[31m✗ %s\033[0m\n' "$*"; exit 1; }
ask()  { # ask "Question?" default(y/n) → 0 for yes
  [ $YES = 1 ] && { [ "$2" = y ]; return; }
  local a; read -r -p "  $1 [$( [ "$2" = y ] && echo Y/n || echo y/N )] " a; a="${a:-$2}"; [[ "$a" =~ ^[Yy] ]]
}

# ---------------------------------------------------------------- uninstall
if [ $UNINSTALL = 1 ]; then
  say "Removing OpenSky's services"
  systemctl --user disable --now opensky.service opensky-calendar.service 2>/dev/null || true
  [ -f "$UNITS/opensky-airplay.service" ] || [ -f "$UNITS/opensky-spotify.service" ] && "$REPO/tools/addons/music.sh" remove
  rm -f "$UNITS/opensky.service" "$UNITS/opensky-calendar.service" "$AUTOSTART" "$HOME/.local/bin/opensky"
  for f in /etc/udev/rules.d/90-opensky-backlight.rules /etc/modules-load.d/opensky-i2c.conf /etc/NetworkManager/conf.d/90-opensky-wifi.conf; do [ -f "$f" ] && sudo rm -f "$f"; done
  systemctl --user daemon-reload 2>/dev/null || true
  ok "Stopped and removed. Your settings and data are still in $CONFIG"
  if ask "Also delete the runtime in $RUNTIME (MagicMirror, Node.js, Python)?" n; then rm -rf "$RUNTIME"; ok "Deleted $RUNTIME"; fi
  exit 0
fi

# ---------------------------------------------------------------- the newest release
# A fresh copy starts on the newest release (v…), not on whatever is newest on main that day. Testers who want main:
# opensky.json → "update": { "channel": "main" }. `opensky update` follows the same rule.
if [ -d "$REPO/.git" ] && [ ! -f "$CONFIG/opensky.json" ] && [ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]; then
  tag=$(git -C "$REPO" -c versionsort.suffix=- tag -l 'v[0-9]*' --sort=-v:refname | head -1)
  if [ -n "$tag" ] && [ "$(git -C "$REPO" rev-parse HEAD)" != "$(git -C "$REPO" rev-parse "$tag^{commit}")" ]; then
    git -C "$REPO" -c advice.detachedHead=false checkout -q "$tag" && echo "Using the newest release: $tag"
    exec "$REPO/install.sh" "${ARGS[@]}"   # the release's own installer
  fi
fi

# ---------------------------------------------------------------- checks
say "Checking this computer"
[ "$(id -u)" != 0 ] || die "Please run this as your normal user (not with sudo) — it asks for sudo itself when needed."
[ "$(uname -s)" = Linux ] || die "OpenSky runs on Linux (Raspberry Pi OS)."
case "$(uname -m)" in
  aarch64|arm64) NODE_ARCH=arm64 ;;
  armv7l) NODE_ARCH=armv7l ;;
  x86_64) NODE_ARCH=x64 ;;
  *) die "Unsupported processor: $(uname -m) (a Raspberry Pi 4 or 5 with 64-bit Raspberry Pi OS is recommended)" ;;
esac
ok "$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-Linux}"), $(uname -m)"
mkdir -p "$RUNTIME"
free_mb=$(df -Pm "$RUNTIME" | awk 'NR==2 {print $4}')
[ "${free_mb:-0}" -ge 1500 ] || die "Not enough free space: about 1.5 GB is needed in $RUNTIME (${free_mb} MB free)."

need=()
for c in git curl xz python3; do command -v "$c" >/dev/null || need+=("$c"); done
python3 -c 'import venv, ensurepip' 2>/dev/null || need+=(python3-venv)
if [ ${#need[@]} -gt 0 ]; then
  pkgs=$(printf '%s\n' "${need[@]}" | sed 's/^xz$/xz-utils/' | tr '\n' ' ')
  say "Installing system packages: $pkgs(needs sudo)"
  sudo apt-get update -q && sudo apt-get install -y -q $pkgs
fi
ok "git, curl, Python ready"

# ---------------------------------------------------------------- Node.js
say "Node.js"
node_ok() { # MagicMirror 2.38 needs Node 22.22.2+ (22.x) or 24+
  "$1" -e 'const [a,b,c]=process.versions.node.split(".").map(Number);process.exit(a>=24||(a===22&&(b>22||(b===22&&c>=2)))?0:1)' 2>/dev/null
}
NODE_BIN=""
if command -v node >/dev/null && node_ok "$(command -v node)"; then
  NODE_BIN="$(dirname "$(command -v node)")"; ok "Using the system's Node.js $(node -v)"
elif [ -x "$RUNTIME/node/bin/node" ] && node_ok "$RUNTIME/node/bin/node"; then
  NODE_BIN="$RUNTIME/node/bin"; ok "Using OpenSky's Node.js $("$NODE_BIN/node" -v)"
else
  name="node-v$NODE_VERSION-linux-$NODE_ARCH"
  echo "  Downloading Node.js $NODE_VERSION (just for OpenSky; the system's Node.js is left alone)…"
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 -o "$tmp/$name.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz"
  curl -fsSL --retry 3 -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " $name.tar.xz\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "The Node.js download didn't verify — please try again."
  rm -rf "$RUNTIME/node"; mkdir -p "$RUNTIME/node"
  tar -xJf "$tmp/$name.tar.xz" -C "$RUNTIME/node" --strip-components 1
  NODE_BIN="$RUNTIME/node/bin"; ok "Node.js $("$NODE_BIN/node" -v) in $RUNTIME/node"
fi
export PATH="$NODE_BIN:$PATH"

# ---------------------------------------------------------------- MagicMirror
say "MagicMirror $MM_VERSION"
if [ ! -d "$MM/.git" ]; then
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$MM_VERSION" https://github.com/MagicMirrorOrg/MagicMirror "$MM"
elif [ "$(git -C "$MM" describe --tags 2>/dev/null)" != "$MM_VERSION" ]; then
  git -C "$MM" fetch -q --depth 1 origin tag "$MM_VERSION" && git -C "$MM" checkout -q -f "$MM_VERSION"
fi
stamp="$MM/node_modules/.opensky-$MM_VERSION-node-$(node -v)"
if [ ! -f "$stamp" ]; then
  echo "  Installing MagicMirror's parts (a few minutes on a Pi)…"
  (cd "$MM" && npm run -s install-mm >"$RUNTIME/install-mm.log" 2>&1) || die "MagicMirror's install failed — see $RUNTIME/install-mm.log"
  touch "$stamp"
fi
ok "MagicMirror ready in $MM"

say "Connecting OpenSky to MagicMirror"
"$REPO/tools/link-mm.sh" "$MM" | sed 's/^/  /'

# ---------------------------------------------------------------- calendar service (CalDAV: iCloud, Fastmail…)
say "Calendar helper (for iCloud / Fastmail / Nextcloud calendars)"
CAL_OK=1
{ [ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"; } &&
  "$VENV/bin/pip" install -q --disable-pip-version-check -r "$REPO/services/calendar-service/requirements.txt" >"$RUNTIME/pip.log" 2>&1 \
  && ok "Ready" || { CAL_OK=0; warn "Couldn't set it up (see $RUNTIME/pip.log). Everything else works; re-run ./install.sh to try again."; }

# ---------------------------------------------------------------- your settings
say "Your settings ($CONFIG)"
"$NODE_BIN/node" "$REPO/tools/first-run.js" $( [ $YES = 1 ] && echo --yes )   # no pipe: the questions must show (see first-run.js)
if [ ! -f "$CONFIG/secrets.json" ]; then
  cp "$CONFIG/secrets.example.json" "$CONFIG/secrets.json"; ok "Created secrets.json (for passwords and keys — only this Pi reads it)"
fi
chmod 600 "$CONFIG/secrets.json"
mkdir -p "$HOME/Pictures"
# camera pages play through ffmpeg: only for families that have one
if ! command -v ffmpeg >/dev/null && python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get("cameras") else 1)' "$CONFIG/opensky.json" 2>/dev/null \
  && ask "Install ffmpeg, so your camera can show on the screen? (needs sudo)" y; then
  sudo apt-get install -y -q ffmpeg && ok "ffmpeg ready (for cameras)" || warn "Couldn't install ffmpeg — cameras won't show until you run: sudo apt install ffmpeg"
fi

# ---------------------------------------------------------------- the `opensky` command
mkdir -p "$HOME/.local/bin"
ln -sfn "$REPO/tools/opensky" "$HOME/.local/bin/opensky"
ok "The 'opensky' command is ready (opensky help)"

if [ $SERVICES = 0 ]; then
  say "Done (no services added — --no-services)"
  echo "  Start it by hand:  OPENSKY_HOME=$RUNTIME $REPO/tools/opensky run"
  exit 0
fi

# ---------------------------------------------------------------- start at login
say "Starting OpenSky with the desktop"
mkdir -p "$UNITS" "$(dirname "$AUTOSTART")"
ENVS="Environment=OPENSKY_SETTINGS=$CONFIG/opensky.json
Environment=OPENSKY_SECRETS=$CONFIG/secrets.json
Environment=OPENSKY_LOCAL_CALENDAR=$CONFIG/local-calendar.json
Environment=OPENSKY_LOCAL_LISTS=$CONFIG/lists.json
Environment=OPENSKY_CALENDAR_CACHE=$CONFIG/calendar-cache"
cat > "$UNITS/opensky-calendar.service" <<EOF
[Unit]
Description=OpenSky calendar helper (CalDAV; listens on this Pi only)

[Service]
$ENVS
ExecStart=$VENV/bin/python $REPO/services/calendar-service/calendar_service.py
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
EOF
cat > "$UNITS/opensky.service" <<EOF
[Unit]
Description=OpenSky screen (MagicMirror)
Wants=opensky-calendar.service
After=opensky-calendar.service

[Service]
$ENVS
Environment=PATH=$NODE_BIN:/usr/local/bin:/usr/bin:/bin
Environment=OPENSKY_MM=$MM
WorkingDirectory=$MM
ExecStart=$REPO/tools/opensky-start
Restart=on-failure
RestartSec=5
# MagicMirror quits cleanly on SIGINT; systemd's default SIGTERM ends Electron with exit 1, so every
# 'opensky stop' left the service "failed" (a red ✗ in opensky status)
KillSignal=SIGINT
EOF
# The screen needs the desktop's display, so the desktop starts it (systemd keeps it running and restarts it)
cat > "$AUTOSTART" <<EOF
[Desktop Entry]
Type=Application
Name=OpenSky
Comment=Family calendar screen
Exec=sh -c 'systemctl --user import-environment WAYLAND_DISPLAY DISPLAY XDG_RUNTIME_DIR XDG_SESSION_TYPE; systemctl --user restart opensky.service'
X-GNOME-Autostart-enabled=true
EOF
systemctl --user daemon-reload
[ $CAL_OK = 1 ] && systemctl --user enable -q --now opensky-calendar.service && ok "Calendar helper running"
# add-ons that are installed keep working after an update (their services name this folder and this Node.js)
if [ -f "$UNITS/opensky-airplay.service" ] || [ -f "$UNITS/opensky-spotify.service" ]; then
  OPENSKY_HOME="$RUNTIME" "$REPO/tools/addons/music.sh" units && ok "Music add-on up to date"
fi
ok "Starts automatically when the desktop starts"

# ---------------------------------------------------------------- screen blanking + auto login (Raspberry Pi OS)
if command -v raspi-config >/dev/null; then
  if [ "$(sudo -n raspi-config nonint get_blanking 2>/dev/null || echo ?)" != 1 ] && ask "Keep the screen from going blank by itself? (OpenSky has its own Sleep button) (needs sudo)" y; then
    sudo raspi-config nonint do_blanking 1 && ok "Screen blanking off (after the next restart)"
  fi
  if [ "$(sudo -n raspi-config nonint get_autologin 2>/dev/null || echo ?)" != 0 ] && ask "Log in automatically at power-on, so OpenSky starts by itself? (needs sudo)" y; then
    sudo raspi-config nonint do_boot_behaviour B4 && ok "Desktop auto-login on"
  fi
fi

# ---------------------------------------------------------------- brightness from the Settings page
if ls /sys/class/backlight/* >/dev/null 2>&1; then
  # a display with a backlight (e.g. the official Pi touch display): let the video group set it
  if [ ! -f /etc/udev/rules.d/90-opensky-backlight.rules ] && ask "Let OpenSky set the display's brightness? (needs sudo)" y; then
    echo 'SUBSYSTEM=="backlight", ACTION=="add", RUN+="/bin/chgrp video /sys/class/backlight/%k/brightness /sys/class/backlight/%k/bl_power", RUN+="/bin/chmod g+w /sys/class/backlight/%k/brightness /sys/class/backlight/%k/bl_power"' \
      | sudo tee /etc/udev/rules.d/90-opensky-backlight.rules >/dev/null
    for b in /sys/class/backlight/*/brightness /sys/class/backlight/*/bl_power; do [ -e "$b" ] && sudo chgrp video "$b" && sudo chmod g+w "$b"; done
    id -nG | grep -qw video || sudo usermod -aG video "$USER"
    ok "Brightness control on"
  fi
elif ! command -v ddcutil >/dev/null || ! lsmod | grep -q '^i2c_dev' || ! id -nG | grep -qw i2c; then
  # an HDMI monitor: most take brightness commands over the cable (DDC/CI)
  if ask "Let OpenSky set the monitor's brightness over HDMI? (installs ddcutil; needs sudo)" y; then
    command -v ddcutil >/dev/null || sudo apt-get install -y -q ddcutil
    lsmod | grep -q '^i2c_dev' || { echo i2c-dev | sudo tee /etc/modules-load.d/opensky-i2c.conf >/dev/null; sudo modprobe i2c-dev; }
    id -nG | grep -qw i2c || sudo usermod -aG i2c "$USER"
    ok "Brightness over HDMI set up (if the monitor supports it; Settings shows which method it uses)"
  fi
fi

# ---------------------------------------------------------------- Wi-Fi power saving
# With power saving on, the Pi's Wi-Fi can miss phones and computers trying to reach it: phone setup then doesn't load
WIFI_CONF=/etc/NetworkManager/conf.d/90-opensky-wifi.conf
if [ -d /sys/class/net/wlan0/wireless ] && [ -d /etc/NetworkManager/conf.d ] && [ ! -f "$WIFI_CONF" ]; then
  if ask "Keep the Wi-Fi awake, so your phone can always reach the screen? (needs sudo)" y; then
    printf '[connection]\n# OpenSky: Wi-Fi power saving can make the Pi miss phones trying to reach it (phone setup)\nwifi.powersave = 2\n' | sudo tee "$WIFI_CONF" >/dev/null
    sudo iw dev wlan0 set power_save off 2>/dev/null || true
    ok "Wi-Fi stays awake"
  fi
fi

if [ -n "${WAYLAND_DISPLAY:-}" ] && ask "Start OpenSky now?" y; then
  systemctl --user import-environment WAYLAND_DISPLAY DISPLAY XDG_RUNTIME_DIR XDG_SESSION_TYPE 2>/dev/null || true
  systemctl --user restart opensky.service && ok "Starting — it appears in a few seconds"
fi

say "All set!"
cat <<EOF
  Settings:  $CONFIG/opensky.json      (docs/configure.md explains every setting)
  Secrets:   $CONFIG/secrets.json      (calendar passwords, Todoist token…)
  Photos:    put pictures in ~/Pictures, or plug in a USB stick with photos
  Commands:  opensky restart · opensky status · opensky logs · opensky update
  Help:      docs/troubleshooting.md
EOF
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "  (Open a new terminal for the 'opensky' command to work.)";; esac
