#!/usr/bin/env bash
# Offline tests for scripts/ci-runner/runner-base-decision.sh.
#
# EC2 ランナーの verify が失敗したとき、新しいベースを保留するかの判定を純関数として固定する。
# AWS もネットワークも使わない。
#
# Run: bash tests/runner-base-decision.test.sh   (exit 0 = all pass)

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$ROOT_DIR/scripts/ci-runner/runner-base-decision.sh"

PASS=0 FAIL=0
ok() {
  PASS=$((PASS + 1))
  printf '  ✓ %s\n' "$1"
}
bad() {
  FAIL=$((FAIL + 1))
  printf '  ✗ %s\n' "$1"
}

D_NEW="sha256:$(printf '1%.0s' $(seq 64))"
D_OLD="sha256:$(printf '2%.0s' $(seq 64))"

# expect <name> <expected stdout> <mode> [VAR=value ...]
expect() {
  local name="$1" want="$2" mode="$3"
  shift 3
  local got rc=0
  got="$(env -i PATH="$PATH" "$@" bash "$TARGET" "$mode" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ] && [ "$got" = "$want" ]; then
    ok "$name"
  else
    bad "$name (want='${want}' got='${got}' rc=${rc})"
  fi
}

echo "push-verify-failure（push 経路の verify 失敗で hold するか。ベースが last-good と違うときだけ）"
expect "ベースが last-good と違えば hold" hold push-verify-failure \
  NEW_BASE_DIGEST="$D_NEW" LAST_GOOD_BASE_DIGEST="$D_OLD"
expect "ベースが last-good と同じなら manual（原因でないベースを保留しない）" manual push-verify-failure \
  NEW_BASE_DIGEST="$D_OLD" LAST_GOOD_BASE_DIGEST="$D_OLD"
expect "NEW_BASE_DIGEST が空なら manual" manual push-verify-failure \
  NEW_BASE_DIGEST="" LAST_GOOD_BASE_DIGEST="$D_OLD"
expect "LAST_GOOD_BASE_DIGEST が空（last-good が無い・読めない）なら manual" manual push-verify-failure \
  NEW_BASE_DIGEST="$D_NEW" LAST_GOOD_BASE_DIGEST=""

echo "未対応のモード（candidate は以前あって消したモード）"
for mode in "" bogus candidate; do
  rc=0
  out="$(env -i PATH="$PATH" NEW_BASE_DIGEST="$D_NEW" LAST_GOOD_BASE_DIGEST="$D_OLD" \
    bash "$TARGET" "$mode" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 2 ] && [ -z "$out" ]; then
    ok "'${mode}' は exit 2 で、stdout に何も出さない"
  else
    bad "'${mode}' は exit 2 で、stdout に何も出さない (got='${out}' rc=${rc})"
  fi
done

echo ""
echo "PASS=${PASS} FAIL=${FAIL}"
[ "$FAIL" -eq 0 ]
