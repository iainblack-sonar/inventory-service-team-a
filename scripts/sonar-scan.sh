#!/usr/bin/env bash
# Local code analysis: server tests with coverage, then a SonarQube scan. Needs only Docker and git.
#
#   SONAR_PROJECT_KEY=... SONAR_ORGANIZATION=... scripts/sonar-scan.sh   (with SONAR_TOKEN exported, see README)
#
# Required env: SONAR_TOKEN, SONAR_PROJECT_KEY, SONAR_ORGANIZATION.
# Optional env for a pull request analysis (set all three): SONAR_PR_KEY (PR number),
# SONAR_PR_BRANCH (PR branch), SONAR_PR_BASE (target branch, e.g. main).
# Without them, the current git branch is analysed; set SONAR_BRANCH to analyse under another branch name.
#
# The scanner is the npm package @sonar/scan (a root devDependency), run in the same node image as the
# tests, so it is native on arm64 and amd64. It downloads a JRE from SonarQube Cloud on first use and
# caches it in the docker volume "sonar-scan-cache", so repeat scans are fast.
set -euo pipefail

SONAR_URL="https://sonarcloud.io"   # SonarQube Cloud; a SONAR_HOST_URL in your shell is ignored
NODE_IMAGE="node:22"
SCAN_CACHE_VOLUME="sonar-scan-cache"   # scanner JRE and plugin cache

: "${SONAR_TOKEN:?set SONAR_TOKEN}"
: "${SONAR_PROJECT_KEY:?set SONAR_PROJECT_KEY}"
: "${SONAR_ORGANIZATION:?set SONAR_ORGANIZATION}"

cd "$(git rev-parse --show-toplevel)"

# Settings for the scan. Settings come from sonar-project.properties.
args=(
  "-Dsonar.host.url=$SONAR_URL"
  "-Dsonar.projectKey=$SONAR_PROJECT_KEY"
  "-Dsonar.organization=$SONAR_ORGANIZATION"
)
if [ -n "${SONAR_PR_KEY:-}" ]; then
  : "${SONAR_PR_BRANCH:?set SONAR_PR_BRANCH with SONAR_PR_KEY}"
  : "${SONAR_PR_BASE:?set SONAR_PR_BASE with SONAR_PR_KEY}"
  args+=(
    "-Dsonar.pullrequest.key=$SONAR_PR_KEY"
    "-Dsonar.pullrequest.branch=$SONAR_PR_BRANCH"
    "-Dsonar.pullrequest.base=$SONAR_PR_BASE"
  )
  url="$SONAR_URL/dashboard?id=$SONAR_PROJECT_KEY&pullRequest=$SONAR_PR_KEY"
else
  branch="${SONAR_BRANCH:-$(git rev-parse --abbrev-ref HEAD)}"
  [ "$branch" != HEAD ] || { echo "detached HEAD: check out a branch first (or set SONAR_BRANCH)" >&2; exit 1; }
  args+=("-Dsonar.branch.name=$branch")
  url="$SONAR_URL/dashboard?id=$SONAR_PROJECT_KEY&branch=$branch"
fi

# Server tests with coverage (-> server/coverage/lcov.info), then the scan, in one node container.
# node_modules stay in throwaway container volumes, so a local install is left alone.
# SONAR_TOKEN is passed by name only and read from the environment by the scanner; it is never in
# an argument list. It is removed from the environment of npm and the tests (`env -u`).
npmrc=()
[ -f "$HOME/.npmrc" ] && npmrc=(-v "$HOME/.npmrc:/root/.npmrc:ro")
docker run --rm -v "$PWD":/usr/src -w /usr/src \
  -v /usr/src/node_modules -v /usr/src/server/node_modules -v /usr/src/client/node_modules \
  -v "$SCAN_CACHE_VOLUME":/sonar-cache -e SONAR_USER_HOME=/sonar-cache \
  -e SONAR_TOKEN \
  ${npmrc[@]+"${npmrc[@]}"} "$NODE_IMAGE" \
  sh -c 'env -u SONAR_TOKEN npm ci --no-audit --no-fund &&
    env -u SONAR_TOKEN npm run test:coverage -w server &&
    git config --global --add safe.directory /usr/src &&
    exec node_modules/.bin/sonar-scanner-npm "$@"' sonar-scan "${args[@]}"

echo "Analysis submitted: $url"
