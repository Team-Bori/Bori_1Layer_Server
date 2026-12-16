# 행보관 운영 배포

서버(LXC, 2코어 / RAM 2GB / 디스크 10GB)에 Docker compose로 `postgres` + `app` + `web`을 띄운다.

```
push(main) ─▶ GitHub Actions ─▶ GHCR ◀─ 서버 cron(update.sh, 5분마다 pull)
  Bori_1Layer_Server  →  ghcr.io/team-bori/haengbogwan-api   (Spring Boot)
  Bori_Client         →  ghcr.io/team-bori/haengbogwan-web   (정적 파일 + nginx, /api·/ws → app:8080)
```

- 서버 접속(`xquare.xyz:22022`)은 대화형 셸만 열어 주는 중계라 `ssh 명령`·`scp`가 막혀 있다. 그래서 밀어 넣지 않고 서버가 당겨 온다.
- 빌드는 GitHub에서 한다. 서버 RAM으로는 gradle 빌드가 빠듯하다.
- 도메인 하나(`https://haengbogwan.dsmhs.kr`)에 프론트, `/api`, `/ws`를 같이 둔다. HTTPS는 앞단(담당자 쪽 프록시)이 끝내고 컨테이너 80으로 넘긴다.
- 메모리 상한: postgres 384m, app 900m(힙은 그 60%), web 64m.

## 처음 한 번

**GitHub**: 두 레포의 main에 push되어 Actions가 한 번 돌고 나면, Team-Bori 조직의 Packages에서
`haengbogwan-api`, `haengbogwan-web`을 각각 열어 Package settings → Change visibility → Public.
(비공개로 두면 서버에서 `docker login ghcr.io`가 필요하다)

**서버**:

```bash
cd ~/haengbogwan            # .env는 이미 있다 (deploy/.env.example 참고, chmod 600)
curl -fsSLO https://raw.githubusercontent.com/Team-Bori/Bori_1Layer_Server/main/deploy/compose.yaml
curl -fsSLO https://raw.githubusercontent.com/Team-Bori/Bori_1Layer_Server/main/deploy/update.sh
chmod +x update.sh
./update.sh                 # 첫 기동 (이미지 받는 데 몇 분)
docker compose ps
( crontab -l 2>/dev/null; echo '*/5 * * * * /root/haengbogwan/update.sh >> /root/haengbogwan/update.log 2>&1' ) | crontab -
```

`DB_PASSWORD`는 한 번 띄운 뒤에 바꾸면 안 된다. postgres는 데이터 폴더를 처음 만들 때만 이 값을 쓴다.

## 이후 배포

main에 push → Actions(몇 분) → 5분 안에 서버가 새 이미지로 교체. 교체하는 동안 몇십 초 끊긴다.
`compose.yaml`이나 `update.sh`가 바뀌었을 때만 서버에서 위 `curl` 두 줄을 다시 친다.

## 확인

```bash
cd ~/haengbogwan
docker compose ps
docker compose logs -f app                                       # "Started BoriApplication"
tail update.log                                                  # 갱신 기록
curl -s -o /dev/null -w "%{http_code}\n" localhost/              # 200
curl -s -o /dev/null -w "%{http_code}\n" localhost/api/users/me  # 401 (로그인 전)
```

라즈베리파이(L2) 접속 주소는 `wss://haengbogwan.dsmhs.kr/ws/l2`.

## 주의

- 새 환경변수를 쓰려면 `.env`뿐 아니라 `compose.yaml`의 `environment:`에도 추가해야 한다. 컨테이너에는 거기 적힌 것만 들어간다.
- 되돌리기: `compose.yaml`의 `:latest`를 Actions가 붙인 `sha-xxxxxxx` 태그로 바꾸고 `docker compose up -d`. 그동안 cron은 그 태그를 유지한다.
- 지표(`metric_sample`)는 30일 지나면 매일 04:30에 지워진다. 디스크가 10GB라 `df -h /`를 가끔 본다.
- DB 접속: `docker compose exec postgres psql -U bori -d bori`
