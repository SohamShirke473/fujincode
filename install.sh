#!/usr/bin/env sh
set -eu

REPO="${FUJIN_REPO:-SohamShirke473/fujincode}"
VERSION="${FUJIN_VERSION:-latest}"
INSTALL_DIR="${FUJIN_INSTALL_DIR:-$HOME/.local/bin}"

detect_target() {
  os="$(uname -s)"
  arch="$(uname -m)"

  case "$os" in
    Darwin) os_id="darwin" ;;
    Linux) os_id="linux" ;;
    *)
      echo "Unsupported OS: $os" >&2
      echo "Download a release manually from https://github.com/$REPO/releases" >&2
      exit 1
      ;;
  esac

  case "$arch" in
    arm64|aarch64) arch_id="arm64" ;;
    x86_64|amd64) arch_id="x64" ;;
    *)
      echo "Unsupported architecture: $arch" >&2
      exit 1
      ;;
  esac

  libc_suffix=""
  if [ "$os_id" = "linux" ]; then
    if ls /lib/ld-musl-* >/dev/null 2>&1 || (ldd --version 2>&1 | grep -qi musl); then
      libc_suffix="-musl"
    fi
  fi

  printf '%s-%s%s' "$os_id" "$arch_id" "$libc_suffix"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo ""
  fi
}

TARGET="$(detect_target)"
ARCHIVE="fujin-${TARGET}.tar.gz"

if [ "$VERSION" = "latest" ]; then
  BASE_URL="https://github.com/${REPO}/releases/latest/download"
else
  BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

echo "Installing FujinCode (${TARGET})..."

if ! curl -fsSL "${BASE_URL}/${ARCHIVE}" -o "${TMP_DIR}/${ARCHIVE}"; then
  echo "Failed to download ${BASE_URL}/${ARCHIVE}" >&2
  echo "Make sure a release has been published at https://github.com/${REPO}/releases" >&2
  exit 1
fi

if curl -fsSL "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" 2>/dev/null; then
  EXPECTED="$(grep "  ${ARCHIVE}\$" "${TMP_DIR}/SHA256SUMS.txt" | awk '{print $1}' || true)"
  ACTUAL="$(sha256_file "${TMP_DIR}/${ARCHIVE}")"
  if [ -n "$EXPECTED" ] && [ -n "$ACTUAL" ] && [ "$EXPECTED" != "$ACTUAL" ]; then
    echo "Checksum verification failed for ${ARCHIVE}" >&2
    exit 1
  fi
fi

tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "${TMP_DIR}"

mkdir -p "$INSTALL_DIR"
cp "${TMP_DIR}/fujin-${TARGET}/fujin" "${INSTALL_DIR}/fujin"
chmod 755 "${INSTALL_DIR}/fujin"
ln -sf "fujin" "${INSTALL_DIR}/fujincode"

echo "Installed fujin -> ${INSTALL_DIR}/fujin"
echo "Linked fujincode -> ${INSTALL_DIR}/fujincode"

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    echo ""
    echo "Add ${INSTALL_DIR} to your PATH:"
    echo "  export PATH=\"${INSTALL_DIR}:\$PATH\""
    ;;
esac

echo ""
echo "Run \`fujin\` in any project directory to start."
