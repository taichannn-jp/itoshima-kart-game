#!/usr/bin/env bash
# 先行ジョブ(itoshima-kart-fix-1117)の完了を待って建物侵入修正を起動する
for i in $(seq 1 120); do
  if grep -q "\[agy-run\] success\|\[agy-run\] all models failed\|failed with all models" ~/workspace/itoshima-game/agy-kart-fix.log 2>/dev/null; then break; fi
  sleep 30
done
echo "- itoshima-kart-fix2-buildings | $(date '+%Y-%m-%d %H:%M') 起動 (agy-run.sh経由、fix1完了待ちチェーン) | ~/workspace/itoshima-game/agy-kart-fix2.log | コース上の建物侵入を検出・移動＋配置時チェック | running | 未" >> ~/workspace/jobs/REGISTRY.md
~/workspace/jobs/agy-run.sh ~/workspace/itoshima-game ~/workspace/itoshima-game/agy-kart-fix2.log "BUILD_PROMPT_KART_FIX2.md を読み、その指示に従ってコース上の建物を解消してください。検証テストの結果と移動した建物の一覧をログに残してください。"
