#!/usr/bin/env bash
set -euo pipefail

SKILL_NAME="make-no-mistakes"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

WANT_CLAUDE=0
WANT_CODEX=0
WANT_ANTIGRAVITY=0
USE_COPY=0
FORCE=0
NO_BUILD=0
UNINSTALL=0

usage() {
  cat <<'EOF'
Install the make-no-mistakes skill and Rust live DAG viewer into Claude Code, Codex, and Antigravity.

Usage:
  ./install.sh [options]

Target selection (default: install into all three tools):
  --claude        Target Claude Code (${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/make-no-mistakes)
  --codex         Target Codex (${CODEX_HOME:-$HOME/.codex}/skills/make-no-mistakes)
  --antigravity   Target Antigravity (${GEMINI_HOME:-$HOME/.gemini}/skills/make-no-mistakes)

Mode options:
  --copy          Copy files (and built binary) into each target directory instead of symlinking
  --force         Overwrite existing non-symlink files or directories
  --no-build      Skip building the Rust viewer binary (`cargo build --release`)
  --uninstall     Remove make-no-mistakes from the selected tool skill directories
  -h, --help      Show this help text
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --claude)
      WANT_CLAUDE=1
      ;;
    --codex)
      WANT_CODEX=1
      ;;
    --antigravity)
      WANT_ANTIGRAVITY=1
      ;;
    --copy)
      USE_COPY=1
      ;;
    --force)
      FORCE=1
      ;;
    --no-build)
      NO_BUILD=1
      ;;
    --uninstall)
      UNINSTALL=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      echo "Run './install.sh --help' for usage." >&2
      exit 1
      ;;
  esac
  shift
done

if [[ $WANT_CLAUDE -eq 0 && $WANT_CODEX -eq 0 && $WANT_ANTIGRAVITY -eq 0 ]]; then
  WANT_CLAUDE=1
  WANT_CODEX=1
  WANT_ANTIGRAVITY=1
fi

TARGETS=()
LABELS=()

if [[ $WANT_CLAUDE -eq 1 ]]; then
  CLAUDE_ROOT="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  TARGETS+=("$CLAUDE_ROOT/skills/$SKILL_NAME")
  LABELS+=("Claude Code")
fi
if [[ $WANT_CODEX -eq 1 ]]; then
  CODEX_ROOT="${CODEX_HOME:-$HOME/.codex}"
  TARGETS+=("$CODEX_ROOT/skills/$SKILL_NAME")
  LABELS+=("Codex")
fi
if [[ $WANT_ANTIGRAVITY -eq 1 ]]; then
  GEMINI_ROOT="${GEMINI_HOME:-$HOME/.gemini}"
  TARGETS+=("$GEMINI_ROOT/skills/$SKILL_NAME")
  LABELS+=("Antigravity")
fi

ensure_rust_binary() {
  if [[ $NO_BUILD -eq 1 || $UNINSTALL -eq 1 ]]; then
    return 0
  fi
  if [[ -x "$SCRIPT_DIR/target/release/make-no-mistakes" ]]; then
    return 0
  fi
  if ! command -v cargo >/dev/null 2>&1; then
    echo "error: cargo not found; install Rust (https://rustup.rs) or re-run with --no-build" >&2
    exit 1
  fi
  echo "Building Rust DAG viewer in $SCRIPT_DIR..."
  (cd "$SCRIPT_DIR" && cargo build --release)
}

copy_skill_tree() {
  local dest="$1"
  mkdir -p "$dest"
  local item
  for item in SKILL.md README.md LICENSE Cargo.toml Cargo.lock src web examples assets; do
    if [[ -e "$SCRIPT_DIR/$item" ]]; then
      cp -R "$SCRIPT_DIR/$item" "$dest/$item"
    fi
  done
  if [[ $NO_BUILD -eq 0 && -x "$SCRIPT_DIR/target/release/make-no-mistakes" ]]; then
    mkdir -p "$dest/target/release"
    cp "$SCRIPT_DIR/target/release/make-no-mistakes" "$dest/target/release/make-no-mistakes"
  fi
}

install_target() {
  local label="$1"
  local dest="$2"
  local parent
  parent="$(dirname "$dest")"

  if [[ "$dest" == "$SCRIPT_DIR" ]]; then
    echo "[$label] already located at $dest (skipping)"
    return 0
  fi

  mkdir -p "$parent"

  if [[ -L "$dest" ]]; then
    local existing_target
    existing_target="$(readlink "$dest" || true)"
    if [[ $USE_COPY -eq 0 && "$existing_target" == "$SCRIPT_DIR" ]]; then
      echo "[$label] already linked: $dest -> $SCRIPT_DIR"
      return 0
    fi
    rm -f "$dest"
  elif [[ -e "$dest" ]]; then
    if [[ $FORCE -ne 1 ]]; then
      echo "error: [$label] $dest already exists and is not a symlink (pass --force to overwrite)" >&2
      exit 1
    fi
    rm -rf "$dest"
  fi

  if [[ $USE_COPY -eq 1 ]]; then
    copy_skill_tree "$dest"
    echo "[$label] copied skill to $dest"
  else
    ln -s "$SCRIPT_DIR" "$dest"
    echo "[$label] linked $dest -> $SCRIPT_DIR"
  fi
}

uninstall_target() {
  local label="$1"
  local dest="$2"

  if [[ "$dest" == "$SCRIPT_DIR" ]]; then
    echo "error: [$label] refusing to uninstall source checkout $dest" >&2
    exit 1
  fi

  if [[ -L "$dest" ]]; then
    rm -f "$dest"
    echo "[$label] removed symlink $dest"
  elif [[ -d "$dest" ]]; then
    if [[ -f "$dest/SKILL.md" || $FORCE -eq 1 ]]; then
      rm -rf "$dest"
      echo "[$label] removed directory $dest"
    else
      echo "error: [$label] $dest does not look like a $SKILL_NAME install (pass --force to remove)" >&2
      exit 1
    fi
  elif [[ -e "$dest" ]]; then
    if [[ $FORCE -eq 1 ]]; then
      rm -f "$dest"
      echo "[$label] removed file $dest"
    else
      echo "error: [$label] $dest is not a symlink or skill directory (pass --force to remove)" >&2
      exit 1
    fi
  else
    echo "[$label] not installed at $dest"
  fi
}

ensure_rust_binary

for i in "${!TARGETS[@]}"; do
  if [[ $UNINSTALL -eq 1 ]]; then
    uninstall_target "${LABELS[$i]}" "${TARGETS[$i]}"
  else
    install_target "${LABELS[$i]}" "${TARGETS[$i]}"
  fi
done

if [[ $UNINSTALL -eq 0 ]]; then
  echo ""
  echo "Done. Launch the live DAG viewer with:"
  echo "  $SCRIPT_DIR/target/release/make-no-mistakes --plan /path/to/your-project/docs/plan_dag.md --port 4317"
fi
