// 학생 시연 화면. 빌드 없이 docs/api.md의 REST와 /ws/client만 쓴다.
"use strict";

const STEP_TITLES = { fetch: "GitHub에서 가져오기", transfer: "릴레이 Pi로 전송", install: "보드에 설치", run: "실행 확인" };
const STEP_ORDER = ["fetch", "transfer", "install", "run"];
const AVAILABILITY = {
  FREE: ["사용 가능", "ok"],
  MY_TURN: ["내 차례", "ok"],
  MY_SESSION: ["내 세션 실행 중", "info"],
  BUSY: ["사용 중", "warn"],
  RESERVED: ["대기자 차례", "warn"],
  OFFLINE: ["오프라인", "dim"],
  MAINTENANCE: ["점검 중", "dim"],
  BROKEN: ["고장", "bad"],
  NOT_EXECUTABLE: ["실행 불가", "dim"],
};
const END_REASONS = { NORMAL: "정상 종료", IDLE: "유휴 자동 종료", FAILED: "실행 실패", FORCED: "강제 종료" };
const METRICS = [
  { key: "fps", label: "처리 속도", unit: "fps", digits: 1 },
  { key: "latencyMs", label: "지연 시간", unit: "ms", digits: 2 },
  { key: "accuracyPct", label: "정확도", unit: "%", digits: 1 },
  { key: "memPct", label: "메모리", unit: "%", digits: 1 },
];
const FORMATS = ["tflite-micro", "onnx", "tflite", "tensorrt", "pytorch"];
const MAX_SAMPLES = 180;
const MAX_LOG_LINES = 300;
const ACTIVITY_EVERY_MS = 30_000;

const state = {
  user: null,
  boards: [],
  session: null,
  lastSession: null,
  queue: null,
  history: [],
  selectedBoardId: null,
  choice: { kind: "verified", modelId: null, githubUrl: "", linkNote: "", modelFormat: "tflite-micro", sizeMb: 1 },
  samples: [],
  logs: [],
  ended: null,
  chartKey: "latencyMs",
  socket: "closed",
  busy: false,
  // 실패한 동작과 그 이유. 화면 위쪽이 아니라 누른 버튼 바로 밑에 보여 준다.
  error: null,
  signup: false,
};

const app = document.getElementById("app");
let lastActivityAt = 0;

/* ───────────── 서버 ───────────── */

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error((data && data.message) || `요청이 실패했습니다 (${response.status})`);
    error.status = response.status;
    error.code = data && data.code;
    throw error;
  }
  return data;
}

async function loadAll() {
  const [boards, me, history] = await Promise.all([
    api("GET", "/api/cloud/boards"),
    api("GET", "/api/cloud/me"),
    api("GET", "/api/cloud/me/sessions?days=7"),
  ]);
  state.boards = boards;
  state.queue = me.queue;
  state.history = history;
  const previous = state.session && state.session.id;
  // 종료 알림보다 먼저 보낸 요청의 답이 늦게 오면 끝난 세션이 되살아난다. 끝난 걸 본 세션은 다시 받지 않는다.
  const session = me.session && state.ended && state.ended.sessionId === me.session.id ? null : me.session;
  state.session = session;
  if (session) state.lastSession = session;
  if (session && session.id !== previous) {
    state.selectedBoardId = session.boardId;
    await seedMetrics(session.id);
  }
  if (!state.selectedBoardId || !state.boards.some((b) => b.id === state.selectedBoardId)) {
    const usable = state.boards.find((b) => canStart(b));
    state.selectedBoardId = usable ? usable.id : state.boards[0] && state.boards[0].id;
  }
}

// 새로고침해도 그래프가 비지 않게, 진행 중 세션의 최근 5분을 먼저 채운다.
async function seedMetrics(sessionId) {
  state.samples = [];
  state.logs = [];
  try {
    const series = await api("GET", `/api/cloud/sessions/${sessionId}/metrics?range=300`);
    state.samples = series.buckets.filter((b) => b.fps != null).map((b) => ({ ...b, t: toDate(b.t) }));
  } catch {
    // 지표가 아직 없으면 실시간 값만 그린다
  }
}

function connectSocket() {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${scheme}://${location.host}/ws/client`);
  state.socket = "connecting";
  renderConn();
  socket.onopen = () => {
    state.socket = "open";
    renderConn();
  };
  socket.onmessage = (event) => onPush(JSON.parse(event.data));
  socket.onclose = () => {
    state.socket = "closed";
    renderConn();
    if (!state.user) return;
    // 끊긴 동안 놓친 상태는 /api/cloud/me로 다시 맞춘다 (docs/api.md 실시간)
    setTimeout(async () => {
      if (!state.user) return;
      await refresh();
      connectSocket();
    }, 3000);
  };
}

function onPush({ type, data }) {
  if (type === "deploy_progress") {
    if (!state.session || state.session.id !== data.sessionId) return;
    const step = state.session.steps.find((s) => s.step === data.step);
    if (step) {
      step.state = data.state;
      step.message = data.message;
    }
    if (data.step === "fetch" && data.state === "DONE") state.session.phase = "DEPLOYING";
    if (data.step === "run" && data.state === "DONE") {
      state.session.phase = "RUNNING";
      state.session.lastActiveAt = new Date().toISOString();
    }
    renderSession();
  } else if (type === "metric") {
    if (!state.session || state.session.id !== data.sessionId) return;
    for (const sample of data.samples) state.samples.push({ ...sample, t: toDate(sample.t) });
    state.samples = state.samples.slice(-MAX_SAMPLES);
    renderSession();
  } else if (type === "serial_log") {
    if (!state.session || state.session.id !== data.sessionId) return;
    const now = new Date();
    for (const line of data.lines) state.logs.push({ t: now, line });
    state.logs = state.logs.slice(-MAX_LOG_LINES);
    renderSession();
  } else if (type === "session_ended") {
    const ended = [state.session, state.lastSession].find((s) => s && s.id === data.sessionId);
    const already = state.ended && state.ended.sessionId === data.sessionId;
    if (ended && !already) {
      // 결과 화면은 이 순간의 지표를 복사해 둔다. 뒤에 오는 갱신이 지워도 남게.
      state.ended = { ...data, session: ended, samples: [...state.samples], logs: [...state.logs] };
    }
    if (state.session && state.session.id === data.sessionId) state.session = null;
    refresh();
  } else if (type === "queue") {
    state.queue = data;
    refresh();
  }
}

async function refresh() {
  try {
    await loadAll();
  } catch (error) {
    if (error.status === 401) return showLogin();
  }
  render();
}

/* ───────────── 동작 ───────────── */

async function startSession() {
  const board = selectedBoard();
  const c = state.choice;
  const body = c.kind === "verified"
    ? { aiModelId: c.modelId }
    : { githubUrl: checkGithubLink(c.githubUrl).url, modelFormat: c.modelFormat, sizeMb: Number(c.sizeMb) };
  await act("start", async () => {
    state.ended = null;
    state.samples = [];
    state.logs = [];
    state.session = await api("POST", `/api/cloud/boards/${board.id}/sessions`, body);
    state.lastSession = state.session;
    await loadAll();
  });
}

async function endSession() {
  await act("end", () => api("POST", `/api/cloud/sessions/${state.session.id}/end`));
}

async function joinQueue() {
  await act("queue", async () => {
    state.queue = await api("POST", `/api/cloud/boards/${selectedBoard().id}/queue`);
    await loadAll();
  });
}

async function leaveQueue() {
  await act("leave", async () => {
    await api("DELETE", "/api/cloud/queue");
    await loadAll();
  });
}

async function act(action, work) {
  state.busy = true;
  state.error = null;
  render();
  try {
    await work();
  } catch (error) {
    if (error.status === 401) return showLogin();
    state.error = { action, message: error.message, at: Date.now() };
  } finally {
    state.busy = false;
    render();
  }
}

// 15분 유휴 타이머는 조작 신호로만 초기화된다. 너무 자주 보내지 않게 30초에 한 번으로 묶는다.
function noteActivity() {
  if (!state.session || state.session.phase !== "RUNNING") return;
  const now = Date.now();
  if (now - lastActivityAt < ACTIVITY_EVERY_MS) return;
  lastActivityAt = now;
  state.session.lastActiveAt = new Date().toISOString();
  api("POST", `/api/cloud/sessions/${state.session.id}/activity`).catch(() => {});
}

/* ───────────── 로그인 ───────────── */

async function boot() {
  try {
    state.user = await api("GET", "/api/users/me");
  } catch {
    return showLogin();
  }
  await refresh();
  connectSocket();
  setInterval(tick, 1000);
  setInterval(() => {
    if (!state.session && !state.busy) refreshBoards();
  }, 10_000);
  for (const name of ["pointerdown", "keydown"]) document.addEventListener(name, noteActivity, { passive: true });
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (sessionView && document.getElementById("session")) renderSession();
    }, 150);
  });
}

async function refreshBoards() {
  try {
    state.boards = await api("GET", "/api/cloud/boards");
    renderBoards();
  } catch {
    // 다음 주기에 다시 받는다
  }
}

function showLogin() {
  state.user = null;
  renderWho();
  app.replaceChildren(document.getElementById("login-tpl").content.cloneNode(true));
  const card = app.querySelector(".login");
  const form = app.querySelector("#login-form");
  const error = app.querySelector("#login-error");
  const toggle = app.querySelector("#login-toggle");
  const applyMode = () => {
    card.classList.toggle("signup", state.signup);
    app.querySelector("#login-title").textContent = state.signup ? "가입하기" : "로그인";
    app.querySelector("#login-submit").textContent = state.signup ? "가입하고 들어가기" : "로그인";
    toggle.textContent = state.signup ? "이미 계정이 있으면 로그인" : "처음이면 가입하기";
    form.name.required = state.signup;
    form.studentNo.required = state.signup;
  };
  toggle.addEventListener("click", () => {
    state.signup = !state.signup;
    applyMode();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    const value = Object.fromEntries(new FormData(form));
    try {
      if (state.signup) {
        await api("POST", "/api/auth/signup", value);
      }
      await api("POST", "/api/auth/login", { email: value.email, password: value.password });
      location.reload();
    } catch (failure) {
      error.textContent = failure.message;
    }
  });
  applyMode();
}

async function logout() {
  await api("POST", "/api/auth/logout").catch(() => {});
  location.reload();
}

/* ───────────── 화면 ───────────── */

function render() {
  if (!state.user) return;
  renderWho();
  renderConn();
  app.replaceChildren(
    el("div", { id: "banner" }),
    el("div", { id: "main" }),
    el("section", { class: "card", id: "history" }),
  );
  renderBanner();
  if (state.session || state.ended) {
    document.getElementById("main").append(el("section", { class: "card", id: "session" }));
    renderSession();
  } else {
    document.getElementById("main").append(
      el("div", { class: "grid2" }, [
        el("section", { class: "card", id: "boards" }),
        el("section", { class: "card", id: "chooser" }),
      ]),
    );
    renderBoards();
    renderChooser();
  }
  renderHistory();
}

function renderWho() {
  const who = document.getElementById("who");
  if (!state.user) return who.replaceChildren();
  const out = el("button", { class: "ghost", type: "button" }, ["로그아웃"]);
  out.addEventListener("click", logout);
  who.replaceChildren(el("span", {}, [`${state.user.name} · ${state.user.studentNo}`]), out);
}

function renderConn() {
  const conn = document.getElementById("conn");
  if (!state.user) return conn.replaceChildren();
  const [text, tone] = {
    open: ["실시간 연결됨", "ok"],
    connecting: ["연결 중", "warn"],
    closed: ["실시간 끊김 · 다시 연결 중", "bad"],
  }[state.socket];
  conn.replaceChildren(el("span", { class: `pill ${tone}` }, [text]));
}

function renderBanner() {
  const box = document.getElementById("banner");
  if (!box) return;
  const parts = [];
  const q = state.queue;
  if (q && !state.session) {
    const text = q.state === "READY"
      ? `${q.boardName} 차례가 왔습니다. ${clock(toDate(q.expiresAt))}까지 접속하세요.`
      : `${q.boardName} 대기 ${q.position}번째 (최대 ${q.capacity}명)`;
    const cancel = el("button", { class: "link", type: "button" }, ["대기 취소"]);
    cancel.addEventListener("click", leaveQueue);
    parts.push(el("div", { class: `banner ${q.state === "READY" ? "ok" : "info"}` }, [text, " ", withError(cancel, "leave")]));
  }
  box.replaceChildren(...parts);
  box.style.display = parts.length ? "grid" : "none";
  box.style.gap = "10px";
}

function renderBoards() {
  const box = document.getElementById("boards");
  if (!box) return;
  const list = el("div", { class: "boards" });
  for (const board of state.boards) {
    const [label, tone] = AVAILABILITY[board.availability] || [board.availability, "dim"];
    const selectable = !["OFFLINE", "MAINTENANCE", "BROKEN", "NOT_EXECUTABLE"].includes(board.availability);
    const button = el("button", { class: "board", type: "button", "aria-pressed": String(board.id === state.selectedBoardId) }, [
      el("div", { class: "chip" }, [board.boardType]),
      el("div", {}, [
        el("strong", {}, [board.name]),
        el("div", { class: "sub" }, [`${board.spec} · ${board.piName}`]),
        el("div", { class: "sub" }, [
          `실행 ${board.totalRuns}회`,
          board.queueCount ? ` · 대기 ${board.queueCount}/${board.queueCapacity}` : "",
        ]),
      ]),
      el("span", { class: `badge ${tone}` }, [label]),
    ]);
    if (!selectable) button.disabled = true;
    button.addEventListener("click", () => {
      state.selectedBoardId = board.id;
      state.choice.modelId = null;
      state.error = null;
      renderBoards();
      renderChooser();
      renderBanner();
    });
    list.append(button);
  }
  if (!state.boards.length) list.append(el("p", { class: "empty" }, ["등록된 보드가 없습니다."]));
  box.replaceChildren(el("header", {}, [el("h2", {}, ["1. 보드 고르기"]), el("span", { class: "muted" }, [`${state.boards.length}대`])]), list);
}

function renderChooser() {
  const box = document.getElementById("chooser");
  if (!box) return;
  const board = selectedBoard();
  if (!board) return box.replaceChildren(el("p", { class: "empty" }, ["보드를 먼저 고르세요."]));
  const c = state.choice;
  if (c.kind === "verified" && !board.models.some((m) => m.id === c.modelId)) {
    c.modelId = board.models[0] ? board.models[0].id : null;
    if (!board.models.length) c.kind = "own";
  }

  const models = el("div", { class: "models" });
  for (const model of board.models) {
    const radio = el("input", { type: "radio", name: "model" });
    radio.checked = c.kind === "verified" && c.modelId === model.id;
    radio.addEventListener("change", () => {
      c.kind = "verified";
      c.modelId = model.id;
      renderChooser();
    });
    const stat = model.runCount
      ? `평균 ${fmt(model.avgFps, 1)} fps · 정확도 ${fmt(model.avgAccuracy, 1)}% · ${model.runCount}회`
      : "아직 실행 기록 없음";
    models.append(el("label", { class: "model" }, [
      radio,
      el("div", {}, [el("strong", {}, [model.name]), el("div", { class: "muted mono" }, [model.format])]),
      el("div", { class: "stat" }, [stat]),
    ]));
  }

  const ownRadio = el("input", { type: "radio", name: "model" });
  ownRadio.checked = c.kind === "own";
  ownRadio.addEventListener("change", () => {
    c.kind = "own";
    renderChooser();
  });
  models.append(el("label", { class: "model" }, [
    ownRadio,
    el("div", {}, [el("strong", {}, ["내 GitHub 저장소"]), el("div", { class: "muted" }, ["bori.yaml이 있는 공개 저장소나 폴더 링크"])]),
    el("div", { class: "stat" }, [`최대 ${board.uploadLimitMb} MB`]),
  ]));

  const parts = [el("header", {}, [el("h2", {}, ["2. 모델 고르기"]), el("span", { class: "muted" }, [board.name])]), models];
  if (c.kind === "own") {
    const url = el("input", { type: "url", placeholder: "https://github.com/계정/저장소/tree/main/폴더" });
    url.value = c.githubUrl;
    const hint = el("p", { class: "link-hint", id: "link-hint" });
    url.addEventListener("input", () => { c.githubUrl = url.value; c.linkNote = ""; clearError("start"); updateStart(); });
    // 파일 링크 등을 고친 링크로 바꿔 보여 준다. 입력 중에 바꾸면 커서가 튀어서 칸을 벗어날 때 바꾼다.
    url.addEventListener("blur", () => {
      const checked = checkGithubLink(url.value);
      if (checked.url && checked.url !== url.value.trim()) {
        // 고친 뒤에도 무엇을 바꿨는지 남겨 둔다 (다음 입력 때 지운다)
        c.linkNote = checked.note || "링크 모양을 고쳤습니다";
        url.value = checked.url;
        c.githubUrl = checked.url;
        updateStart();
      }
    });
    const format = el("select", {});
    for (const f of FORMATS) {
      const option = el("option", { value: f }, [f]);
      option.selected = f === c.modelFormat;
      format.append(option);
    }
    format.addEventListener("change", () => { c.modelFormat = format.value; });
    const size = el("input", { type: "number", min: "1", max: String(board.uploadLimitMb) });
    size.value = c.sizeMb;
    size.addEventListener("input", () => { c.sizeMb = size.value; clearError("start"); updateStart(); });
    parts.push(el("div", { class: "own" }, [
      el("label", {}, ["저장소 또는 폴더 링크", url]),
      hint,
      el("div", { class: "row" }, [el("label", {}, ["형식", format]), el("label", {}, ["크기 (MB)", size])]),
    ]));
  }

  const start = el("button", { class: "primary", type: "button", id: "start" }, ["보드에 올리고 실행"]);
  start.addEventListener("click", startSession);
  const actions = el("div", { class: "actions" }, [withError(start, "start")]);
  if (["BUSY", "RESERVED"].includes(board.availability) && !state.queue) {
    const wait = el("button", { class: "ghost", type: "button" }, ["대기 등록"]);
    wait.addEventListener("click", joinQueue);
    actions.append(withError(wait, "queue"));
  }
  if (state.busy) actions.append(el("span", { class: "muted" }, [el("span", { class: "spinner" }), " 요청 중"]));
  parts.push(actions);
  box.replaceChildren(...parts);
  updateStart();
}

// 실패한 버튼은 테두리를 빨갛게 하고, 실패한 그 순간에만 살짝 흔든다. 이유는 버튼 바로 밑에 작게 쓴다.
function withError(button, action) {
  const error = state.error && state.error.action === action ? state.error : null;
  const wrap = el("div", { class: "btn-wrap" }, [button]);
  if (!error) return wrap;
  button.classList.add("btn-error");
  if (Date.now() - error.at < 600) button.classList.add("shake");
  wrap.append(el("p", { class: "btn-msg", id: `btn-msg-${action}` }, [error.message]));
  return wrap;
}

// 입력을 고치기 시작하면 지난 실패 표시는 지운다.
function clearError(action) {
  if (!state.error || state.error.action !== action) return;
  state.error = null;
  const msg = document.getElementById(`btn-msg-${action}`);
  if (msg) {
    msg.previousElementSibling.classList.remove("btn-error", "shake");
    msg.remove();
  }
}

function updateStart() {
  const start = document.getElementById("start");
  if (!start) return;
  const board = selectedBoard();
  const c = state.choice;
  let ready = c.kind === "verified" ? c.modelId != null : false;
  const hint = document.getElementById("link-hint");
  if (c.kind === "own") {
    const checked = checkGithubLink(c.githubUrl);
    if (!checked.note && c.linkNote) checked.note = c.linkNote;
    ready = !!checked.url && Number(c.sizeMb) > 0;
    if (hint) {
      hint.className = `link-hint ${checked.url ? (checked.note ? "fixed" : "ok") : c.githubUrl.trim() ? "bad" : ""}`;
      hint.textContent = checked.url
        ? `${checked.note ? `${checked.note}. ` : ""}${checked.folder ? `${checked.folder} 폴더` : "저장소 최상위"}의 bori.yaml을 씁니다.`
        : checked.problem || "저장소 링크나 bori.yaml이 있는 폴더 링크를 넣으세요.";
    }
  }
  start.disabled = state.busy || !board || !canStart(board) || !ready;
}

// L1(GithubRepoUrl)과 같은 규칙으로 링크를 미리 본다. 고칠 수 있는 모양은 고친 링크를 돌려준다.
// 결과: { url, folder, note } 또는 { problem }
const GH_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const GH_OWNER = /^[A-Za-z0-9-]{1,39}$/;

function checkGithubLink(raw) {
  let text = (raw || "").trim();
  if (!text) return { problem: "" };
  const notes = [];
  if (/^(www\.)?github\.com\//i.test(text)) text = `https://${text}`;
  text = text.replace(/^http:\/\//i, "https://").replace(/^https:\/\/www\.github\.com\//i, "https://github.com/");
  if (/[?#]/.test(text)) {
    text = text.replace(/[?#].*$/, "");
    notes.push("주소 뒤의 ?·# 부분을 뗐습니다");
  }
  if (/^https:\/\/raw\.githubusercontent\.com\//i.test(text)) {
    return { problem: "파일 다운로드 링크입니다. GitHub에서 bori.yaml이 있는 폴더를 열고 그 주소를 넣으세요." };
  }
  const match = /^https:\/\/github\.com\/(.+)$/.exec(text);
  if (!match) return { problem: "https://github.com/ 으로 시작하는 GitHub 링크여야 합니다." };
  const parts = match[1].replace(/\/+$/, "").split("/");
  const [owner, repoRaw, kind, ref, ...rest] = parts;
  const repo = (repoRaw || "").replace(/\.git$/, "");
  if (!owner || !repo) return { problem: "저장소 이름까지 넣어야 합니다: https://github.com/계정/저장소" };
  if (!GH_OWNER.test(owner) || !GH_NAME.test(repo)) return { problem: "계정·저장소 이름에는 영문, 숫자, . _ - 만 쓸 수 있습니다." };
  const base = `https://github.com/${owner}/${repo}`;
  if (!kind) return { url: base, folder: "", note: notes.join(", ") };
  if (kind === "blob") {
    if (!ref || !rest.length) return { problem: "파일 링크입니다. bori.yaml이 있는 폴더 링크를 넣으세요." };
    // 파일 링크면 그 파일이 들어 있는 폴더 링크로 바꾼다 (bori.yaml을 눌러 주소를 복사한 경우)
    rest.pop();
    notes.push("파일 링크라서 그 파일이 있는 폴더 링크로 바꿨습니다");
  } else if (kind !== "tree") {
    return { problem: `GitHub의 ${kind} 페이지 링크입니다. 저장소나 폴더 링크를 넣으세요.` };
  }
  if (!ref) return { url: base, folder: "", note: notes.join(", ") };
  if (!GH_NAME.test(ref)) return { problem: "브랜치 이름에는 영문, 숫자, . _ - 만 쓸 수 있습니다 (/ 가 들어간 브랜치는 안 됩니다)." };
  const bad = rest.find((segment) => !GH_NAME.test(segment) || segment === "." || segment === "..");
  if (bad !== undefined) return { problem: `폴더 이름 "${bad}"에는 영문, 숫자, . _ - 만 쓸 수 있습니다.` };
  const folder = rest.join("/");
  return { url: `${base}/tree/${ref}${folder ? `/${folder}` : ""}`, folder, note: notes.join(", ") };
}

// 지표는 1초마다 온다. 카드 전체를 다시 만들면 누르던 버튼이 바뀌어 클릭이 사라지므로,
// 단계가 바뀔 때만 다시 만들고 평소에는 숫자·그래프·출력만 바꾼다.
let sessionView = null;

function renderSession() {
  const box = document.getElementById("session");
  if (!box) return render();
  const view = currentView();
  const key = [view.session.id, view.ended ? "ended" : view.session.phase, state.busy, state.chartKey, view.samples.length > 0].join("|");
  if (!sessionView || sessionView.box !== box || sessionView.key !== key) buildSession(box, view, key);
  updateSession(view);
}

function currentView() {
  const ended = !state.session && state.ended;
  return {
    ended,
    session: state.session || state.ended.session,
    samples: state.session ? state.samples : state.ended.samples,
    logs: state.session ? state.logs : state.ended.logs,
  };
}

function buildSession(box, view, key) {
  const { ended, session, samples } = view;
  const head = el("div", { class: "session-head" }, [
    el("div", {}, [
      el("h2", {}, [`${session.boardName} · ${session.modelLabel}`]),
      el("div", { class: "meta" }, [`${session.piName} · ${shortSlot(session.usbSlot)} · ${clock(toDate(session.startedAt))} 시작`]),
    ]),
  ]);
  if (ended) {
    const reason = END_REASONS[state.ended.reason] || state.ended.reason;
    const tone = state.ended.reason === "FAILED" ? "bad" : "ok";
    const close = el("button", { class: "ghost", type: "button" }, ["다른 보드 고르기"]);
    close.addEventListener("click", () => {
      state.ended = null;
      render();
    });
    head.append(el("div", { class: "actions", style: "margin:0" }, [el("span", { class: `badge ${tone}` }, [reason]), close]));
  } else {
    const end = el("button", { class: "danger", type: "button" }, ["종료하기"]);
    end.disabled = state.busy;
    end.addEventListener("click", endSession);
    const phase = { FETCHING: "준비 중", DEPLOYING: "배포 중", RUNNING: "실행 중" }[session.phase] || session.phase;
    head.append(el("div", { class: "actions", style: "margin:0" }, [
      el("span", { class: `badge ${session.phase === "RUNNING" ? "ok" : "info"}` }, [phase]),
      el("span", { class: "muted", id: "idle" }, [idleText(session)]),
      withError(end, "end"),
    ]));
  }

  const parts = [head];
  if (ended && state.ended.message) parts.push(el("div", { class: `banner ${state.ended.reason === "FAILED" ? "bad" : "info"}` }, [state.ended.message]));
  const steps = el("div", { class: "steps" });
  parts.push(el("h3", {}, ["배포 단계"]), steps);

  const refs = { box, key, steps };
  if (samples.length || session.phase === "RUNNING") {
    const tabs = el("div", { class: "chart-tabs" }, METRICS.map((m) => {
      const tab = el("button", { type: "button", "aria-pressed": String(state.chartKey === m.key) }, [m.label]);
      tab.addEventListener("click", () => {
        state.chartKey = m.key;
        renderSession();
      });
      return tab;
    }));
    refs.count = el("h3", {});
    refs.tiles = el("div", { class: "tiles" });
    refs.chart = el("div", {});
    parts.push(
      refs.count,
      refs.tiles,
      el("div", { class: "chart-box" }, [
        refs.chart,
        el("div", { class: "chart-foot" }, [
          el("p", { class: "muted" }, ["MCU는 CPU·온도·전력을 재지 않습니다. 정확도는 평가가 끝난 뒤부터 나옵니다."]),
          tabs,
        ]),
      ]),
    );
  }
  refs.log = el("div", { class: "log" });
  parts.push(el("h3", { style: "margin-top:6px" }, ["보드 출력"]), refs.log);

  box.style.display = "grid";
  box.style.gap = "14px";
  box.replaceChildren(...parts);
  sessionView = refs;
}

function updateSession(view) {
  const { ended, session, samples, logs } = view;
  const v = sessionView;
  v.steps.replaceChildren(...STEP_ORDER.map((name, i) => {
    const step = session.steps.find((s) => s.step === name) || { state: "WAITING" };
    const status = { WAITING: "대기", STARTED: "진행 중", DONE: "완료", FAILED: "실패" }[step.state] || step.state;
    return el("div", { class: `step ${step.state}` }, [
      el("span", { class: "num" }, [`${i + 1}단계`]),
      el("strong", {}, [STEP_TITLES[name]]),
      el("span", { class: "msg" }, [step.state === "STARTED" && !ended ? el("span", { class: "spinner" }) : "", " ", status]),
      step.message ? el("span", { class: "msg" }, [step.message]) : "",
    ]);
  }));
  if (v.tiles) {
    const latest = samples[samples.length - 1] || {};
    v.count.textContent = `실시간 지표 · ${samples.length}개`;
    v.tiles.replaceChildren(...METRICS.map((m) =>
      el("div", { class: "tile" }, [el("small", {}, [m.label]), el("b", {}, [fmt(latest[m.key], m.digits)]), el("span", {}, [latest[m.key] == null ? "" : m.unit])])));
    v.chart.replaceChildren(chart(samples, METRICS.find((m) => m.key === state.chartKey), v.chart.clientWidth));
  }
  const stick = v.log.scrollHeight - v.log.scrollTop - v.log.clientHeight < 24;
  v.log.replaceChildren(...(logs.length
    ? logs.map((l) => el("div", {}, [el("span", { class: "t" }, [clock(l.t)]), l.line]))
    : [el("span", { class: "t" }, ["보드 출력이 여기에 나옵니다."])]));
  // 위로 올려 읽는 중이면 아래로 끌어내리지 않는다
  if (stick) v.log.scrollTop = v.log.scrollHeight;
}

// 그래프를 실제 칸 너비로 그린다. 고정 너비로 그려 늘리면 글자까지 가로로 늘어난다.
function chart(samples, metric, width) {
  const NS = "http://www.w3.org/2000/svg";
  const W = Math.max(320, Math.round(width || 600));
  const H = 180;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "chart");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  const points = samples.filter((s) => s[metric.key] != null);
  const add = (tag, attrs, text) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text != null) node.textContent = text;
    svg.append(node);
    return node;
  };
  if (points.length < 2) {
    add("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, points.length ? "값을 더 모으는 중" : `${metric.label} 값이 아직 없습니다`);
    return svg;
  }
  const values = points.map((p) => p[metric.key]);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.15;
  lo -= pad; hi += pad;
  // 값이 거의 같으면 눈금 글자가 겹쳐 보이므로, 서로 구분될 만큼 자릿수를 늘린다
  const span = hi - lo - 2 * pad;
  const digits = Math.min(4, Math.max(metric.digits, span > 0 ? Math.ceil(-Math.log10(span / 2)) : metric.digits));
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad].map((v) => [v, v.toFixed(digits)]);
  // 왼쪽 여백은 가장 긴 눈금 글자에 맞춘다 (25641.0 같은 큰 fps가 잘리지 않게)
  const left = 12 + Math.max(...ticks.map(([, text]) => text.length)) * 7;
  const right = W - 8, top = 10, bottom = H - 22;
  const x = (i) => left + (i / (points.length - 1)) * (right - left);
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  for (const [v, text] of ticks) {
    add("line", { class: "grid", x1: left, x2: right, y1: y(v), y2: y(v) });
    add("text", { x: left - 6, y: y(v) + 4, "text-anchor": "end" }, text);
  }
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p[metric.key]).toFixed(1)}`).join(" ");
  add("polygon", { class: "area", points: `${x(0)},${bottom} ${line} ${x(points.length - 1)},${bottom}` });
  add("polyline", { class: "line", points: line });
  add("text", { x: left, y: H - 4 }, clock(points[0].t));
  add("text", { x: right, y: H - 4, "text-anchor": "end" }, clock(points[points.length - 1].t));
  return svg;
}

function renderHistory() {
  const box = document.getElementById("history");
  if (!box) return;
  const rows = state.history.slice(0, 10).map((h) => {
    const tone = h.endReason === "FAILED" ? "bad" : h.endReason ? "ok" : "info";
    return el("tr", {}, [
      el("td", {}, [clock(toDate(h.startedAt), true)]),
      el("td", {}, [h.boardName]),
      el("td", {}, [h.modelLabel]),
      el("td", {}, [duration(h.durationSec)]),
      el("td", {}, [h.avgFps == null ? "—" : `${fmt(h.avgFps, 1)} fps`]),
      el("td", {}, [el("span", { class: `badge ${tone}` }, [END_REASONS[h.endReason] || "진행 중"])]),
    ]);
  });
  const table = rows.length
    ? el("table", {}, [
        el("thead", {}, [el("tr", {}, ["시작", "보드", "모델", "시간", "평균 속도", "결과"].map((t) => el("th", {}, [t])))]),
        el("tbody", {}, rows),
      ])
    : el("p", { class: "empty" }, ["최근 7일 동안 실행한 기록이 없습니다."]);
  box.replaceChildren(el("header", {}, [el("h2", {}, ["내 실행 기록"]), el("span", { class: "muted" }, ["최근 7일"])]), table);
}

function tick() {
  const idle = document.getElementById("idle");
  if (idle && state.session) idle.textContent = idleText(state.session);
}

/* ───────────── 도우미 ───────────── */

function selectedBoard() {
  return state.boards.find((b) => b.id === state.selectedBoardId);
}

function canStart(board) {
  return ["FREE", "MY_TURN"].includes(board.availability) && !state.session;
}

function idleText(session) {
  if (session.phase !== "RUNNING") return "";
  const left = Math.max(0, Math.round((toDate(session.lastActiveAt).getTime() + session.idleTimeoutSec * 1000 - Date.now()) / 1000));
  return `자동 종료까지 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

// 서버 시각은 타임존 표기 없는 한국 시간이고, metric의 t만 UTC ISO다 (docs/api.md).
function toDate(value) {
  return value instanceof Date ? value : new Date(value);
}

function clock(date, withDay) {
  if (!date || Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  return withDay ? `${date.getMonth() + 1}/${date.getDate()} ${time.slice(0, 5)}` : time;
}

function duration(seconds) {
  if (seconds < 60) return `${seconds}초`;
  return `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}

function fmt(value, digits) {
  return value == null || Number.isNaN(value) ? "—" : Number(value).toLocaleString("ko-KR", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function shortSlot(slot) {
  const match = /_([0-9A-Za-z]{6,})-if\d+$/.exec(slot || "");
  return match ? `…${match[1].slice(-6)}` : slot;
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children || []) {
    if (child !== "" && child != null) node.append(child);
  }
  return node;
}

boot();
