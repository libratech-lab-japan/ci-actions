#!/usr/bin/env bash
# =============================================================================
# EC2 ランナーのベース追従の判定。AWS もネットワークも呼ばない純関数。
# =============================================================================
#
# 回帰テスト: tests/runner-base-decision.test.sh
#
# 使い方: bash runner-base-decision.sh push-verify-failure（入力は環境変数・判定結果を stdout に 1 語）
#
#   push-verify-failure: push 経路の verify 失敗で保留（hold）するか。push の切替は
#     lockfile・mise の変更が主な契機でベースが last-good と同じことが多く、それを保留すると戻し先が
#     none になり、原因でないベースが保留として残る。両方読めて値が違うときだけ hold。
#     入力: NEW_BASE_DIGEST / LAST_GOOD_BASE_DIGEST　出力: hold / manual（人手の戻しを依頼する）
set -euo pipefail

case "${1:-}" in
  push-verify-failure)
    if [ -n "${NEW_BASE_DIGEST:-}" ] && [ -n "${LAST_GOOD_BASE_DIGEST:-}" ] &&
      [ "$NEW_BASE_DIGEST" != "$LAST_GOOD_BASE_DIGEST" ]; then
      echo hold
    else
      echo manual
    fi
    ;;
  *)
    echo "usage: runner-base-decision.sh push-verify-failure" >&2
    exit 2
    ;;
esac
