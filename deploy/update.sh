#!/usr/bin/env bash
# 서버에서 cron으로 돌린다. GHCR의 :latest가 바뀌었으면 그 컨테이너만 다시 띄운다.
#   */5 * * * * /root/haengbogwan/update.sh >> /root/haengbogwan/update.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"

exec 9>/tmp/haengbogwan-update.lock
flock -n 9 || exit 0   # 이전 실행이 아직 끝나지 않았으면 건너뛴다

before="$(docker compose images -q 2>/dev/null | sort | tr '\n' ' ')"
docker compose pull -q
docker compose up -d --remove-orphans
after="$(docker compose images -q 2>/dev/null | sort | tr '\n' ' ')"

if [ "$before" != "$after" ]; then
  echo "$(date '+%F %T') 갱신됨"
  docker compose ps --format '{{.Service}} {{.Status}}'
  docker image prune -f > /dev/null   # 디스크가 10GB라 옛 이미지를 지운다
fi
