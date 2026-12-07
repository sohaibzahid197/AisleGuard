#!/usr/bin/env bash
# Build the React Command Center into host/dashboard/dist (served by the bridge). SPDX-License-Identifier: Apache-2.0
set -euo pipefail
cd "$(dirname "$0")/../host/dashboard"
[ -d node_modules ] || npm install --no-audit --no-fund
npm run build
