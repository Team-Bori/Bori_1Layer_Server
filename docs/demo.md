# 시연 화면 (`/demo`)

학생 흐름(로그인 → 보드·모델 고르기 → 배포 4단계 → 실시간 지표·보드 출력 → 종료 → 기록)을 실제 서버로 보여 주는 정적 화면이다.
프론트(`Bori_Client`)가 준비되기 전까지 쓴다. 빌드 없이 `src/main/resources/static/demo/`의 HTML·CSS·JS 세 파일이고, `docs/api.md`의 REST와 `/ws/client`만 쓴다.

## 띄우기

```bash
docker compose up -d                       # PostgreSQL (5433)
ADMIN_EMAIL=admin@bori.test ADMIN_PASSWORD=<관리자 비밀번호> \
CORS_ALLOWED_ORIGINS=http://localhost:8080,http://<서버 IP>:8080 \
./gradlew bootRun
```

- 브라우저에서 `http://<서버 IP>:8080/demo`. 학생 계정은 화면에서 가입한다.
- `/ws/client`는 허용 출처만 받으므로 **화면을 여는 주소를 `CORS_ALLOWED_ORIGINS`에 넣는다**.
- 서버를 띄운 채로 `./gradlew test`를 돌릴 때는 **다른 DB를 쓴다** (`DB_NAME=bori_test ./gradlew test`). 테스트가 앱을 띄우면서 모든 보드를 오프라인으로 초기화하는데, 파이는 연결이 끊긴 게 아니라서 `hello`를 다시 보내지 않는다. 보드가 오프라인으로 남으면 파이 서비스를 재시작한다.
- 관리자 API로 릴레이 Pi·보드·검증 모델을 먼저 등록한다 (`docs/api.md` 관리자). 파이의 `.env`에 등록 때 받은 토큰과 `SPRING_WS_URL=ws://<서버 IP>:8080/ws/l2`.

## 보여 주는 것

| 화면 | 쓰는 API |
|---|---|
| 로그인·가입 | `POST /api/auth/signup`, `/api/auth/login`, `GET /api/users/me` |
| 보드 목록 (10초마다 갱신) | `GET /api/cloud/boards` |
| 접속 (검증 모델 또는 내 GitHub 링크) | `POST /api/cloud/boards/{id}/sessions` |
| 배포 4단계, 실시간 지표, 보드 출력, 종료 결과 | `/ws/client`의 `deploy_progress`, `metric`, `serial_log`, `session_ended` |
| 새로고침 복원 | `GET /api/cloud/me`, `GET /api/cloud/sessions/{id}/metrics?range=300` |
| 종료, 유휴 타이머 | `POST /api/cloud/sessions/{id}/end`, `/activity` (조작 30초에 한 번) |
| 대기 | `POST /api/cloud/boards/{id}/queue`, `DELETE /api/cloud/queue` |
| 내 기록 | `GET /api/cloud/me/sessions?days=7` |
