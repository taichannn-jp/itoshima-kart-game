#!/bin/bash
# Sequential overnight queue: wait for the PV title job, then run NIGHT1 -> NIGHT2 -> NIGHT3 via agy-run.sh.
cd ~/workspace/itoshima-game
echo "[queue] waiting for PV job to finish..."
for i in $(seq 1 90); do
  if grep -q "\[agy-run\] success\|\[agy-run\] FAILED\|all models" agy-pv.log 2>/dev/null; then break; fi
  sleep 20
done
echo "[queue] PV done at $(date '+%H:%M:%S'), starting NIGHT1"
~/workspace/jobs/agy-run.sh ~/workspace/itoshima-game ~/workspace/itoshima-game/agy-night1.log "このディレクトリの BUILD_PROMPT_NIGHT1.md を読んで実装してください。一気に完成まで持っていくこと。最後に仕様の報告項目に沿って日本語で報告してください。"
echo "[queue] NIGHT1 done at $(date '+%H:%M:%S'), starting NIGHT2"
~/workspace/jobs/agy-run.sh ~/workspace/itoshima-game ~/workspace/itoshima-game/agy-night2.log "このディレクトリの BUILD_PROMPT_NIGHT2.md を読んで実装してください。一気に完成まで持っていくこと。最後に仕様の報告項目に沿って日本語で報告してください。"
echo "[queue] NIGHT2 done at $(date '+%H:%M:%S'), starting NIGHT3"
~/workspace/jobs/agy-run.sh ~/workspace/itoshima-game ~/workspace/itoshima-game/agy-night3.log "このディレクトリの BUILD_PROMPT_NIGHT3.md を読んで実装してください。一気に完成まで持っていくこと。最後に仕様の報告項目に沿って日本語で報告してください。"
echo "[queue] ALL DONE at $(date '+%H:%M:%S')"
