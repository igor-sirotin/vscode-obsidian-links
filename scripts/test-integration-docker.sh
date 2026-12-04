#!/usr/bin/env bash
# Run the VS Code integration tests inside Docker (useful on headless servers
# that lack the GTK/X libraries VS Code needs).
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=obsidian-style-links-test
docker build -q -t "$IMAGE" - >/dev/null <<'EOF'
FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xauth libgtk-3-0 libnss3 libxss1 libasound2 libgbm1 libxkbfile1 libsecret-1-0 libdrm2 \
    && rm -rf /var/lib/apt/lists/*
EOF

docker run --rm --init \
  -u "$(id -u):$(id -g)" -e HOME=/tmp -e VSCODE_VERSION \
  -v "$PWD":/work -w /work \
  "$IMAGE" \
  bash -c 'npm run compile && npm run bundle && xvfb-run -a node out/test/integration/runTests.js'
