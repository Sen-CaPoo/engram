// 管理介面與常駐程式之間的 HTTP 契約。
// 這份檔案就是規格：常駐程式（app/src/agent）必須實作下列每一個端點，回傳型別與 40 號文件 §15 一致。
// 展示版（__DEMO__）改用 demo.js 的記憶體內實作，介面程式碼完全相同。
//
// 共通規則
// - 所有端點都在 /api 底下，只接受 JSON 本文；回應一律 JSON。
// - 每個請求帶 X-Engram-Token（常駐程式啟動時產生，注入在 index.html 的 <meta name="engram-token">）。
// - 錯誤回應：HTTP 4xx/5xx，本文 { error: { code, message, hint, en?: { message, hint } } }，code 沿用 EngramError（E_LOCKED、E_AUTH…）。
// - 多語系：給人看的文字是正體中文；有英文版時附在同一個物件的 en 欄位（例如 finding.en.title），介面依語言挑選。
// - SSE：GET /api/events?t=<token>，事件名稱 status | sync | change | finding | job | probe | tidy | autopilot，data 為 JSON。
//
// 端點一覽（方法 路徑 → 回傳）
//   GET  /api/status                         → StatusReport ＋ { agent: { paused, probe: { ok, failed[] } }, tidy: { pending, ready, finishing, total } }
//                                              devices[].lastSyncAt、sync.held[{ ref, reason }]（UI-B1：判斷「真的都同步了」）
//   GET  /api/activity?days=30               → [{ date, added, changed, removed }]
//   GET  /api/memories?scope=&pid=&type=&q=&sort= → MemorySummary[]
//   GET  /api/memory?ref=                    → Memory
//   PUT  /api/memory?ref=      { frontmatter, body, allowSecrets? }   → ActionResult   （內容疑似含金鑰時 E_SECRET；使用者確認不是金鑰後帶 allowSecrets 重送）
//   PUT  /api/memory?ref=      { raw }                 → ActionResult   （frontmatter 格式有誤時，以原始碼模式寫入整份檔案；R-28）
//   POST /api/memory/move      { ref, scope }          → ActionResult
//   POST /api/memory/merge     { refs, into, body }    → ActionResult
//   POST /api/memory/remove    { ref }                 → ActionResult
//   POST /api/memory/restore   { ref, rev }            → ActionResult
//   POST /api/memory/pin       { ref, pinned }         → ActionResult   （寫入 metadata.engram.pinned）
//   GET  /api/search?q=&limit=               → Hit[]
//   GET  /api/projects                       → Project[]
//   POST /api/projects/rename  { pid, name }           → ActionResult
//   POST /api/projects/link    { from, to }            → ActionResult
//   POST /api/identity/bind    { dir, pid? , create? } → Binding
//   POST /api/identity/unbind  { dir }                 → ActionResult
//   GET  /api/identity/pending               → [{ path, pid, encoded, since, reason }]   （等待確認或對話結束後才接上的資料夾）
//   GET  /api/findings                       → Finding[]（不含已忽略或延後的項目）
//   POST /api/findings/dismiss { id, until? }          → { ok }      （until 省略＝永久忽略；M6）
//   GET  /api/secrets/preview?ref=           → { before, after, matches: [{ line, kind }] }   （M5：本機遮蔽，不經過模型）
//   POST /api/secrets/redact   { ref }                 → ActionResult
//   POST /api/secrets/allow    { ref, line }           → { ok }      （「這不是金鑰」）
//   POST /api/apply            { fix }                 → ActionResult（fix.action 例如 'reconcile-bindings'：依權限模式重新對齊綁定，R-52）
//   GET  /api/conflicts                      → Conflict[]（環境設定檔與護欄規則檔的紀錄帶 choices: ['theirs', 'ours']；同步自動修復留下的帶 by: 'heal'）
//   POST /api/conflicts/resolve { id, choice, body? }  → ActionResult（設定檔的紀錄另有 changed、message、en.message；不適用的選項回 E_INVALID，值又被改過回 E_CONFLICT，紀錄都留著）
//   GET  /api/history?ref=&limit=            → Commit[]
//   POST /api/undo             { sha }                 → ActionResult   （資料夾改名的 commit 會整批還原那次改名，SW-4）
//   GET  /api/collisions                     → { plan: [{ path, encoded, others, binding, to, blocked }], history: [{ id, at, items, retired, undoneAt? }] }
//   POST /api/collisions/undo  { id }                  → ActionResult   （整批還原一次撞名資料夾改名）
//   GET  /api/core                           → { text, lines, bytes, chain: [{ path, kind, lines, bytes, depth, isSelf? }] }
//   PUT  /api/core             { text, allowSecrets? } → ActionResult
//   GET  /api/core/guidelines                → { current, proposed, coreLine, lines, adopted }   （41 號 §11 選用步驟）
//   POST /api/core/guidelines/adopt          → ActionResult
//   POST /api/core/guidelines/revert         → ActionResult
//   GET  /api/settings                       → { machineLabel, remote, syncIntervalMin, bindAuto: 'confident'|'ask'|'off', reviewWrites: 'on'|'off', autopilot: 'on'|'off', autopilotBudget（US$／月）, healthTime, paused }
//   PUT  /api/settings         { ...部分欄位 }         → 同上
//   POST /api/sync                           → { started: true }   （進度與結果經由 SSE 的 sync 事件）
//   GET  /api/loaded?session=latest          → { sessionId, at, cwd, pid, files: [{ path, kind, bytes, lines, loadReason, parent? }] } | null
//   GET  /api/claude-plugin                  → { state: 'ready'|'disabled'|'missing', plugin, commands[], skills: [{ name, command, description, argumentHint }] }
//                                              （「交給 Claude」引導用：外掛是否已啟用、修好的指令、可用的 /engram 技能）
//   GET  /api/tidy                           → [{ id, createdAt, updatedAt, appliedAt, scope, request, summary, status, counts }]（記憶整理的記錄，新的在前）
//   GET  /api/tidy/record?id=                → TidyRecord ＋ { counts, command, items[].changed[] }（changed：建議之後被改過的記憶；格式見 app/src/tidy/plan.mjs）
//   PUT  /api/tidy/decisions   { id, changes: { <項目 id>: { decision?, note? } } } → { ok }   （decision：accept | keep | archive | custom | null）
//   POST /api/tidy/ready       { id }                  → { ok, command, counts }   （產生執行指令；沒有決定的項目當成維持原狀）
//   POST /api/tidy/undo        { id, item }            → { ok, reverted[] }   （整項復原：依相反順序 engram undo）
//   POST /api/tidy/delete      { id }                  → { ok }
//   GET  /api/memory/usage?ref=              → { tracking, since, reads, last, projects: { pid: n }, byMachine: { mid: n }, daily: [{ date, reads }] }（1.4.0 讀取統計）
//   GET  /api/memory/links?ref=              → { out: [{ name, ref|null }], in: [{ ref, name }] }（1.4.0 [[名稱]] 連結）
//   GET  /api/dream/status?pid=              → { pid, lastRunAt, pending, oldestPendingAt, expiresInDays, retention, sessions }（1.4.0 對話回顧）
//   GET  /api/review                         → [{ ref, kind: 'new'|'changed', sha, name, description, current, previous, previousMissing, changedAt, machine }]（1.4.0 待你確認，H23）
//   POST /api/review/confirm   { items: [{ ref, sha }] } → { ok, confirmed[], stale[] }
//   POST /api/review/revert    { ref, sha }            → ActionResult   （改回確認過的版本；新增的封存。sha 與目前內容不符時 E_CONFLICT）
//   GET  /api/core/suggestions               → [{ id, title, reason, text, en: { title, reason } }]（1.4.0 核心準則建議，H24）
//   POST /api/core/suggestions/apply { ids }           → ActionResult
//   GET  /api/autopilot                      → { enabled, budget: { monthly, used, remaining }, machines: [{ mid, label, self, enabledAt, lastRunAt }], paused[], feedback[], running, runs[] }（1.5.0 自動駕駛；1.6.0 host 改成 machines）
//   GET  /api/autopilot/run?id=              → Run（actions、rejected、skipped、notes、calls、summary；見 app/src/autopilot/run.mjs）
//   POST /api/autopilot/run                  → { started: true }   （進度經由 SSE 的 autopilot 事件）
//   POST /api/autopilot/undo   { id, index? } → { ok, results: [{ index, ok, message? }] }   （index 省略＝整輪依相反順序復原）
//   GET  /api/holding?status=                → [HoldingItem]（2.0.0 保留區；疑似金鑰已遮蔽；local: true 只在這台電腦（含疑似金鑰 secret: true，或含對話原文）；見 app/src/core/holding.mjs）
//   GET  /api/holding/item?id=               → HoldingItem
//   POST /api/holding/adopt    { id }                  → { ok, id, record, item, undo[] }   （交給整理流程寫進記憶；記憶之後被改過時 E_CONFLICT，項目留著）
//   POST /api/holding/dismiss  { id }                  → { ok, item }   （不再自動重審）
//   GET  /api/env                            → { envHealth, fingerprint, findings: Finding[] }（2.0.0 環境健檢；卡片的 fix.action 是 'env-fix'；見 app/src/core/envhealth.mjs）
//   GET  /api/env/diff                       → { machines: [{ mid, label, self, updated, hasEnv }], compared, items: [{ area, key, kind, values: { mid: 值|null }, newer, summary, en }] }
//   POST /api/env/fix          { id }                  → { ok, code, … }   （H29 回 { ok: false, delegated: 'gc', note }）
//   GET  /api/env/profile                    → { present, problem, profile: { env, settings, skills, plugins, updatedAt, by }, overrides, blocked, whitelist }（共用的環境設定檔）
//   GET  /api/env/plan                       → { envSync, profile, settingsFormat, problem?, items: [{ area, key, action, from, to, hash?, approved?, summary, en }], blocked[], unused: { known, windowDays, plugins[] }, changes, pending }（見 app/src/core/envsync.mjs）
//   POST /api/env/apply                      → { ok, applied, pending, backup?, items[] }
//   POST /api/env/undo                       → { ok, id, kind, restored, kept[] }   （還原最近一次套用或外掛開關）
//   POST /api/env/approve      { name?, hash? }        → { ok, count, approved[] }   （name 是 area:key；hash 是 plan 顯示時附的，內容變了 E_CONFLICT；省略 name＝全部）
//   POST /api/env/plugin       { name, enabled }       → { ok, changed, key, enabled }
//   POST /api/env/profile      { action, name }        → { ok, changed, … }   （action：unset、remove-skill、remove-plugin、skip、unskip）
//   GET  /api/guardrails                     → { mode, source, problem?, rules: [{ id, tool, pattern, unless, action, message, source, silentFailure?, addedAt, by, effective,
//                                                approval: 'builtin'|'approved'|'pending'|'not-needed', override: { action, reason, at, until? }|null, hits, blocks, hints, falseBlocks, confirmed, slow }], skipped[], days, totals }
//   POST /api/guardrails/approve { id }               → { ok, id, changed, approval, rule }   （規則檔來的擋下規則在這台核可之後才真的擋下）
//   POST /api/guardrails/test  { command, tool? }      → { mode, tool, verdict: 'block'|'hint'|'pass', matches: [{ id, action, declared, message }], deny?, hints[] }
//   POST /api/guardrails/disable { id }                → { ok, id, changed }   （只在這台電腦停用）
//   POST /api/guardrails/enable  { id }                → { ok, id, changed }   （拿掉這台的覆寫，含誤擋後自動降成提醒的）
//   GET  /api/recall                         → { recall, recallForced, indexLayers, effectiveLayers, index, observe: { days, scopes: { global|machine: { bytes: { off, on }, reference } }, recalled, opened } }
//   GET  /api/update                         → { autoUpdate, local, dev, release: { version, commit, … }|null, last: { at, status, code, reason, en: { reason } }|null }
//   還在實作中的端點（介面先依約定寫好；端點不存在時介面當成「還沒有」）：
//     每週摘要 GET /api/digest?week=YYYY-MM-DD → { week, generatedAt, learned: { created[], updated[] }, graduated[], graduation?: { candidates, needsConfirm, unconfirmed }, holding: { held, withCore }, preferences?: { used, pending, candidates? }, guardrails: { blocked, hinted, falseBlocks }, recall: { surfaced, opened }, env: { findings[] }, autopilot: { runs, costUsd, stopped: [{ at, reason: limit|auth|budget|busy }] }, previous[] }
//       （graduation 與 preferences.candidates 之前存的週沒有；404 或 501 → 介面顯示「還沒有摘要」）
//     自動駕駛遵守的偏好 GET /api/autopilot/preferences → { used: [{ ref, name, description, type, source, en? }], pending: [{ ref, sha, name, description, type, source, graduation?: 'core', en? }], candidates?: [{ ref, sha, name, description, type, scope: 'global'|'machine', source, reads, recalled, graduation?: 'core' }] }
//       （used：判斷時會遵守的偏好與確認來源；pending：還沒採用、按「這是我的偏好」走 POST /api/review/confirm；candidates：常用、但目前內容還沒由使用者本人確認的其他記憶，同樣用 POST /api/review/confirm 確認；404 或 501 → 介面顯示空狀態）
//   GET  /api/agent                          → AgentInfo（見下）
//   POST /api/jobs/run         { id }                  → { started: true }
//   POST /api/jobs/toggle      { id, enabled }         → AgentInfo
//   GET  /api/logs?level=&limit=             → [{ at, level, src, msg }]
//   POST /api/import/plan                    → SweepPlan ＋ { applied, tag, lastImport }（不含 _srcDirs；每個來源附 rev 指紋）
//   POST /api/import/rehearse  { edits }               → { ok, ms, totals, accounting, restore, realUntouched, health[], steps[] }
//   POST /api/import/apply     { edits }               → { ok, tag, copied, skipped, bound, deferred[{ path, reason }], archived, backupOnly }
//       edits.revs 是規劃時各來源的 rev；有變更的來源延後（reason 'changed-since-plan'），全部延後時 tag 為 null
//   POST /api/import/undo      { tag }                 → { ok, unbound, reverted }
//   edits 格式見 app/src/migrate/plan.mjs：{ items: { "<encoded>/<file>": { action?, scope? } }, names: { "<encoded>": 名稱 } }
//   後端實作：app/src/migrate/index.mjs 的 planImport／rehearseImport／applyImport／undoImport
//
// AgentInfo = { pid, version, startedAt, port, claudeVersion, paused,
//               logonTask: { installed, state, launcher, lastRunAt },
//               jobs: [{ id, label, schedule, enabled, nextRunAt, lastRunAt, lastResult: { ok, ms, note } }],
//               probe: { at, claudeVersion, ok, checks: [{ id, label, ok, detail }], rev } }

const DEMO = typeof __DEMO__ !== 'undefined' && __DEMO__;
// 展示模式才載入 demo.js；正式版建置時這段會被整個移除
const demoApi = DEMO ? (await import('./demo.js')).demoApi : null;

function token() {
  return document.querySelector('meta[name="engram-token"]')?.content || '';
}

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `HTTP ${status}`);
    this.status = status;
    this.code = body?.error?.code || 'E_HTTP';
    this.hint = body?.error?.hint || '';
    if (body?.error?.en) this.en = body.error.en;
  }
}

async function request(method, path, body, { keepalive = false } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Engram-Token': token() },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive,
    });
  } catch {
    throw new ApiError(0, { error: {
      code: 'E_AGENT_DOWN', message: '連不到 Engram 常駐程式', hint: '在終端機執行 engram agent，或重新登入 Windows 讓它自動啟動。', // i18n-ignore
      en: { message: 'Cannot reach the Engram agent', hint: 'Run engram agent in a terminal, or sign in to Windows again so it starts automatically.' },
    } });
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

const httpApi = {
  status: () => request('GET', '/api/status'),
  activity: (days = 30) => request('GET', `/api/activity${qs({ days })}`),
  memories: (f = {}) => request('GET', `/api/memories${qs(f)}`),
  memory: (ref) => request('GET', `/api/memory${qs({ ref })}`),
  writeMemory: (ref, frontmatter, body, allowSecrets) => request('PUT', `/api/memory${qs({ ref })}`, { frontmatter, body, allowSecrets }),
  writeMemoryRaw: (ref, raw, allowSecrets) => request('PUT', `/api/memory${qs({ ref })}`, { raw, allowSecrets }),
  moveMemory: (ref, scope) => request('POST', '/api/memory/move', { ref, scope }),
  mergeMemories: (refs, into, body) => request('POST', '/api/memory/merge', { refs, into, body }),
  removeMemory: (ref) => request('POST', '/api/memory/remove', { ref }),
  restoreMemory: (ref, rev) => request('POST', '/api/memory/restore', { ref, rev }),
  pinMemory: (ref, pinned) => request('POST', '/api/memory/pin', { ref, pinned }),
  search: (q, limit = 20) => request('GET', `/api/search${qs({ q, limit })}`),
  projects: () => request('GET', '/api/projects'),
  renameProject: (pid, name) => request('POST', '/api/projects/rename', { pid, name }),
  linkProjects: (from, to) => request('POST', '/api/projects/link', { from, to }),
  bind: (dir, opts) => request('POST', '/api/identity/bind', { dir, ...opts }),
  unbind: (dir) => request('POST', '/api/identity/unbind', { dir }),
  pendingBinds: () => request('GET', '/api/identity/pending'),
  findings: () => request('GET', '/api/findings'),
  dismissFinding: (id, until) => request('POST', '/api/findings/dismiss', { id, until }),
  secretPreview: (ref) => request('GET', `/api/secrets/preview${qs({ ref })}`),
  secretRedact: (ref) => request('POST', '/api/secrets/redact', { ref }),
  secretAllow: (ref, line) => request('POST', '/api/secrets/allow', { ref, line }),
  apply: (fix) => request('POST', '/api/apply', { fix }),
  conflicts: () => request('GET', '/api/conflicts'),
  resolveConflict: (id, choice, body) => request('POST', '/api/conflicts/resolve', { id, choice, body }),
  history: (f = {}) => request('GET', `/api/history${qs(f)}`),
  undo: (sha) => request('POST', '/api/undo', { sha }),
  collisions: () => request('GET', '/api/collisions'),
  collisionsUndo: (id) => request('POST', '/api/collisions/undo', { id }),
  core: () => request('GET', '/api/core'),
  writeCore: (text, allowSecrets) => request('PUT', '/api/core', { text, allowSecrets }),
  guidelines: () => request('GET', '/api/core/guidelines'),
  adoptGuidelines: () => request('POST', '/api/core/guidelines/adopt'),
  revertGuidelines: () => request('POST', '/api/core/guidelines/revert'),
  settings: () => request('GET', '/api/settings'),
  saveSettings: (patch) => request('PUT', '/api/settings', patch),
  sync: () => request('POST', '/api/sync'),
  loaded: () => request('GET', '/api/loaded?session=latest'),
  claudePlugin: () => request('GET', '/api/claude-plugin'),
  tidyList: () => request('GET', '/api/tidy'),
  tidyRecord: (id) => request('GET', `/api/tidy/record${qs({ id })}`),
  tidyDecide: (id, changes, opts) => request('PUT', '/api/tidy/decisions', { id, changes }, opts),
  tidyReady: (id) => request('POST', '/api/tidy/ready', { id }),
  tidyUndo: (id, item) => request('POST', '/api/tidy/undo', { id, item }),
  tidyDelete: (id) => request('POST', '/api/tidy/delete', { id }),
  // 1.4.0
  memoryUsage: (ref) => request('GET', `/api/memory/usage${qs({ ref })}`),
  memoryLinks: (ref) => request('GET', `/api/memory/links${qs({ ref })}`),
  dreamStatus: (pid) => request('GET', `/api/dream/status${qs({ pid })}`),
  reviewList: () => request('GET', '/api/review'),
  reviewConfirm: (items) => request('POST', '/api/review/confirm', { items }),
  reviewRevert: (ref, sha) => request('POST', '/api/review/revert', { ref, sha }),
  coreSuggestions: () => request('GET', '/api/core/suggestions'),
  applyCoreSuggestions: (ids) => request('POST', '/api/core/suggestions/apply', { ids }),
  // 1.5.0
  autopilot: () => request('GET', '/api/autopilot'),
  autopilotRun: (id) => request('GET', `/api/autopilot/run${qs({ id })}`),
  autopilotStart: () => request('POST', '/api/autopilot/run'),
  autopilotUndo: (id, index) => request('POST', '/api/autopilot/undo', { id, index }),
  autopilotResume: (category) => request('POST', '/api/autopilot/resume', { category }),
  // 2.0.0：保留區、環境、護欄、情境召回、自動更新、每週摘要
  holding: (f = {}) => request('GET', `/api/holding${qs(f)}`),
  holdingAdopt: (id) => request('POST', '/api/holding/adopt', { id }),
  holdingDismiss: (id) => request('POST', '/api/holding/dismiss', { id }),
  env: () => request('GET', '/api/env'),
  envDiff: () => request('GET', '/api/env/diff'),
  envFix: (id) => request('POST', '/api/env/fix', { id }),
  envProfile: () => request('GET', '/api/env/profile'),
  envPlan: () => request('GET', '/api/env/plan'),
  envApply: () => request('POST', '/api/env/apply', {}),
  envUndo: () => request('POST', '/api/env/undo', {}),
  /** name 省略＝核可全部等待中的項目；name 是 area:key，hash 是 plan 顯示時附的（之後內容變了會 E_CONFLICT） */
  envApprove: (name, hash) => request('POST', '/api/env/approve', name === undefined ? {} : { name, ...(hash ? { hash } : {}) }),
  envPlugin: (name, enabled) => request('POST', '/api/env/plugin', { name, enabled }),
  /** action：unset（name 是環境變數，或 setting:<鍵>）、remove-skill、remove-plugin、skip、unskip（這台略過，name 寫成 area:名稱） */
  envProfileAction: (action, name) => request('POST', '/api/env/profile', { action, name }),
  guardrails: () => request('GET', '/api/guardrails'),
  guardrailsTest: (command, tool) => request('POST', '/api/guardrails/test', { command, tool }),
  guardrailsDisable: (id) => request('POST', '/api/guardrails/disable', { id }),
  guardrailsEnable: (id) => request('POST', '/api/guardrails/enable', { id }),
  guardrailsApprove: (id) => request('POST', '/api/guardrails/approve', { id }),
  // 自動駕駛遵守的偏好：端點還在實作中，不存在（404）或引擎還不支援（501）時回傳 null
  autopilotPreferences: () => request('GET', '/api/autopilot/preferences').catch((e) => { if (e.status === 404 || e.status === 501) return null; throw e; }),
  recall: () => request('GET', '/api/recall'),
  update: () => request('GET', '/api/update'),
  // 每週摘要：端點不存在（404）或引擎還不支援（501）時回傳 null，介面顯示「還沒有摘要」
  digest: (week) => request('GET', `/api/digest${qs({ week })}`).catch((e) => { if (e.status === 404 || e.status === 501) return null; throw e; }),
  agent: () => request('GET', '/api/agent'),
  runJob: (id) => request('POST', '/api/jobs/run', { id }),
  toggleJob: (id, enabled) => request('POST', '/api/jobs/toggle', { id, enabled }),
  logs: (f = {}) => request('GET', `/api/logs${qs(f)}`),
  importPlan: () => request('POST', '/api/import/plan'),
  importRehearse: (edits) => request('POST', '/api/import/rehearse', { edits }),
  importApply: (edits) => request('POST', '/api/import/apply', { edits }),
  importUndo: (tag) => request('POST', '/api/import/undo', { tag }),
  subscribe(onEvent) {
    const es = new EventSource(`/api/events?t=${encodeURIComponent(token())}`);
    const names = ['status', 'sync', 'change', 'finding', 'job', 'probe', 'tidy', 'autopilot'];
    for (const n of names) es.addEventListener(n, (e) => onEvent(n, JSON.parse(e.data || 'null')));
    return () => es.close();
  },
  isDemo: false,
};

export const api = DEMO ? demoApi : httpApi;
export { ApiError };
