// 展示模式：在瀏覽器記憶體內模擬常駐程式的 HTTP API，形狀與 api.js 契約、40 號 §15 型別完全一致。
// 資料來源：建置時由 tools/ui-build/demo-data.mjs 從開發者的記憶盤點產生（__DEMO_DATA__），沒有時用下方的少量範例。
// 英文展示版（build.mjs --demo-en）改用 demo-sample-en.mjs 的合成資料，介面預設英文。
// 與常駐程式相同，給人看的文字附 en 欄位（finding.en.title 等），介面依語言挑選。
import { setLang } from './i18n.js';
import { buildTidySample, tidyCounts } from './demo-tidy.js';
import { buildAutopilotSample, summarizeRun } from './demo-autopilot.js';
import { createV2Demo } from './demo-v2.js';

/* global __DEMO_DATA__ */
const RAW = typeof __DEMO_DATA__ !== 'undefined' && __DEMO_DATA__ ? __DEMO_DATA__ : fallbackData();
const EN_DATA = RAW.lang === 'en';

const NOW = Date.now();
const minutesAgo = (m) => new Date(NOW - m * 60000).toISOString();
const minutesLater = (m) => new Date(NOW + m * 60000).toISOString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => JSON.parse(JSON.stringify(x));
let seq = 0;
const sha = () => (0x9a3f21c + (seq++) * 7919).toString(16).slice(-7);

// ── 狀態 ─────────────────────────────────────────────
const self = RAW.self;
const other = RAW.other;
const projects = clone(RAW.projects);
const memories = clone(RAW.memories);
// 記憶整理的展示：合成的整理記錄，搬移目標是一個合成的專案
const TIDY_PID = 'order-system-x1y2z';
if (!projects.some((p) => p.pid === TIDY_PID)) {
  projects.push({ pid: TIDY_PID, name: EN_DATA ? 'Order system' : '訂單系統', aliases: [], remotes: ['github.com/example/order-system'], paths: {}, counts: { memories: 3, findings: 0 }, lastActivityAt: new Date(NOW - 26 * 3600000).toISOString(), archived: false, index: { lines: 4, bytes: 320 } });
}
// 審查用的狀態變體：?autopilot=off（關閉，但有執行紀錄）、?autopilot=empty（關閉，從來沒執行過）、
// ?autopilot=limit|auth（最近一輪因為用量上限或登入到期而停止）
const AP_VARIANT = (() => { try { return new URLSearchParams(location.search).get('autopilot'); } catch { return null; } })();
const AP = buildAutopilotSample({ en: EN_DATA, pid: TIDY_PID, now: NOW, self });
// 2.0.0：最近一輪有 2 項建議存進保留區；變體 limit／auth 讓它提前停止（與 app/src/autopilot/run.mjs 的備註相同）
AP.runs[0].held = ['hd-20261119-031522-k7m2', 'hd-20261119-032210-p3x8'];
// 2.0.0 Q6：代你確認時內容和你在對話裡的要求相符；寫進全域、審核員同意過的直接記為確認過；被拒的一項核心事實有依據
{
  const acts = AP.runs[0].actions;
  const c = acts.find((a) => a.kind === 'confirm');
  if (c) c.matchedRequest = true;
  const g = acts.find((a) => a.kind === 'tidy' && a.scope === 'global' && a.action === 'update');
  if (g) g.confirmed = true;
  const rj = AP.runs[0].rejected[0];
  if (rj) Object.assign(rj, { grounded: true, keep: [EN_DATA ? 'The company and title still apply to every project' : '公司與職稱仍適用每個專案'] });
}
// ?autopilot=limit：用量上限約 3 小時後重置（與 app/src/autopilot/state.mjs 的 activeLimit 相同形狀）
const AP_LIMIT = AP_VARIANT === 'limit' ? (() => { const r = new Date(NOW + 3 * 3600e3); r.setMinutes(0, 0, 0); return { at: new Date(NOW - 20 * 60e3).toISOString(), resetAt: r.toISOString(), machine: self.id }; })() : null;
const AP_RESET_HM = AP_LIMIT ? new Date(AP_LIMIT.resetAt).toTimeString().slice(0, 5) : '';
if (AP_VARIANT === 'limit' || AP_VARIANT === 'auth') {
  AP.runs[0].stopped = AP_VARIANT;
  AP.runs[0].notes.push(AP_VARIANT === 'auth'
    ? { task: 'run', note: EN_DATA ? 'The Claude Code sign-in has expired; sign in again (run claude auth login in a terminal). The rest will be handled in the next run' : 'Claude Code 的登入已到期，請重新登入（在終端機執行 claude auth login），其餘的下一輪處理' }
    : { task: 'run', note: EN_DATA ? `Claude's usage limit was reached; the rest will be handled after it resets at ${AP_RESET_HM}` : `已達 Claude 的用量上限，其餘的等 ${AP_RESET_HM} 重置之後再處理` });
}
AP.runs[0].summary = summarizeRun(AP.runs[0]);
let tidyRecords = [...(AP_VARIANT === 'empty' ? [] : AP.tidyRecords), ...buildTidySample({ en: EN_DATA, pid: TIDY_PID, now: NOW })].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
const tidyById = (id) => {
  const r = tidyRecords.find((x) => x.id === id);
  if (!r) throw Object.assign(new Error('找不到整理記錄'), { code: 'E_NOT_FOUND', en: { message: 'Tidy-up record not found' } });
  return r;
};
const tidySummary = () => {
  const n = (st) => tidyRecords.filter((r) => r.status === st).length;
  return { pending: n('pending'), ready: n('ready'), finishing: n('finishing'), total: tidyRecords.length };
};
const trash = [];
const undoers = new Map();
const listeners = new Set();
const emit = (name, data) => listeners.forEach((fn) => fn(name, data));

// 審查用的狀態變體：在網址加上 ?sync=never|offline|auth|error、&stale=1、&probe=fail、&agentdown=1
// &lang=en|zh-TW 指定介面語言（英文展示版預設英文）
const VARIANT = (() => { try { return Object.fromEntries(new URLSearchParams(location.search)); } catch { return {}; } })();
if (VARIANT.lang || EN_DATA) setLang(VARIANT.lang || 'en');
const SYNC_ERRORS = {
  offline: { code: 'E_OFFLINE', message: '連不到 GitHub', hint: '記憶先存在這台；恢復連線後會自動補同步。', en: { message: 'Cannot reach GitHub', hint: 'Memories are kept on this computer and sync automatically once you are back online.' } },
  auth: { code: 'E_AUTH', message: 'GitHub 登入已過期', hint: '執行 gh auth login 重新登入 GitHub；如果 git 的認證沒有交給 GitHub CLI，改在 PowerShell 或 Git Bash 執行 git -C "$HOME/.engram/vault" fetch，依提示在瀏覽器登入。', en: { message: 'Your GitHub sign-in has expired', hint: 'Run gh auth login to sign in to GitHub again. If git does not use GitHub CLI for credentials, run git -C "$HOME/.engram/vault" fetch in PowerShell or Git Bash instead and sign in through the browser when prompted.' } },
  error: { code: 'E_PUSH_PROTECTED', message: 'GitHub 拒絕推送：偵測到疑似金鑰', hint: '在收件匣的「疑似含有金鑰」卡片遮蔽後再同步。', ref: '', en: { message: 'GitHub rejected the push: possible secret detected', hint: 'Redact it from the "possible secret" card in the inbox, then sync again.' } },
};
let sync = VARIANT.sync === 'never'
  ? { state: 'never', lastSuccessAt: null, lastAttemptAt: null, ahead: 12, behind: 0 }
  : SYNC_ERRORS[VARIANT.sync]
    ? { state: VARIANT.sync, lastSuccessAt: minutesAgo(60 * 3), lastAttemptAt: minutesAgo(2), ahead: 2, behind: 0, error: SYNC_ERRORS[VARIANT.sync] }
    : { state: 'ok', lastSuccessAt: minutesAgo(4), lastAttemptAt: minutesAgo(4), ahead: 0, behind: 0 };
let coreText = EN_DATA ? CORE_TEXT_EN() : CORE_TEXT();
const REDACTED = EN_DATA ? '[redacted: stored in Windows Credential Manager]' : '［已遮蔽：存放在 Windows 認證管理員］';
let importState = { applied: false, tag: null };
let guidelinesAdopted = false;
let pendingList = projects.slice(0, 1).map((p) => ({ path: 'C:\\Users\\you\\Desktop\\' + (p.aliases?.[0] || p.name) + '-v2', pid: p.pid, encoded: 'C--Users-you-Desktop-example-v2', since: minutesAgo(35), reason: 'ask' }));
const settings = { machineLabel: RAW.self.label, remote: 'https://github.com/demo/engram-vault.git', syncIntervalMin: 10, bindAuto: 'confident', collisionRename: 'ask', reviewWrites: 'on', autopilot: ['off', 'empty'].includes(AP_VARIANT) ? 'off' : 'on', autopilotBudget: 200, healthTime: '09:30', paused: false,
  // 2.0.0（真的 GET /api/settings 只有 envHealth、envSync；其餘由各自的端點回報，這裡一起存）
  envHealth: VARIANT.env === 'off' ? 'off' : 'on', envSync: 'report', guardrails: 'block', recall: 'on', indexLayers: 'observe', autoUpdate: 'on' };

const byRef = (ref) => memories.find((m) => m.ref === ref);
const projectName = (pid) => projects.find((p) => p.pid === pid)?.name || pid;

function refFor(scope, name) {
  const dir = scope.kind === 'global' ? 'global' : scope.kind === 'machine' ? `machines/${scope.mid}` : `projects/${scope.pid}/memory`;
  return `${dir}/${name}.md`;
}

function frontmatterOf(m) {
  return {
    name: m.name, description: m.description,
    metadata: { type: m.type, modified: m.updatedAt, ...(m.pinned ? { engram: { pinned: true } } : {}) },
  };
}

function rawOf(m) {
  const fm = frontmatterOf(m);
  const lines = ['---', `name: ${fm.name}`, `description: ${fm.description}`, 'metadata:', `  type: ${fm.metadata.type}`, `  modified: ${fm.metadata.modified}`];
  if (m.pinned) lines.push('  engram:', '    pinned: true');
  lines.push('---', '');
  return lines.join('\n') + m.body;
}

function action(message, refs, undo) {
  const s = sha();
  const c = { sha: s, at: new Date().toISOString(), machine: self.id, action: message.split(' ')[0], refs, message, undoable: !!undo };
  commits.unshift(c);
  if (undo) undoers.set(s, undo);
  sync = { ...sync, ahead: sync.ahead + 1 };
  emit('change', { refs });
  emit('status', null);
  return { ok: true, commit: { sha: s, message }, undo: undo ? { sha: s } : undefined };
}

// ── 健康檢查發現（規則式，見 40 號 §13） ─────────────────
const findings = [];
(function seedFindings() {
  // 依資料特徵挑範例（不寫死任何真實檔名），規則與 40 號 §13 的健康檢查相同
  const add = (f) => findings.push({ id: `f_${f.code}_${findings.length}`, ...f });
  const used = new Set();
  const pick = (pred) => { const m = memories.find((x) => !used.has(x.ref) && pred(x)); if (m) used.add(m.ref); return m; };
  const big = [...memories].sort((a, b) => b.size - a.size)[0];
  if (big && big.size > 8 * 1024) { used.add(big.ref); add({ code: 'H10', severity: 'medium', title: `「${big.name}」檔案比較大`, detail: `${(big.size / 1024).toFixed(1)}KB；這筆記憶比較大，每次被讀取會佔用較多上下文。可以釘選或保持原樣，不建議拆分。`, refs: [big.ref], en: { title: `"${big.name}" is large`, detail: `${(big.size / 1024).toFixed(1)}KB. This memory is large, so each time it is read it takes up more context. You can pin it or leave it as is; splitting it is not recommended.` } }); }
  const groups = new Map();
  for (const m of memories) { const k = m.name.split('-')[0]; if (k.length >= 4) groups.set(k, [...(groups.get(k) || []), m]); }
  const dup = [...groups.entries()].find(([, ms]) => ms.length >= 2 && ms.length <= 4 && ms.every((m) => m.scope.kind === ms[0].scope.kind));
  if (dup) { const refs = dup[1].map((m) => m.ref); refs.forEach((r) => used.add(r)); add({ code: 'H07', severity: 'medium', title: `可能重複：${dup[0]} 主題有 ${refs.length} 筆`, detail: '這幾筆記憶的主題重疊。合併成一筆，Claude 讀取時比較不會混淆。', refs, fix: { action: 'merge', args: { refs }, label: '並排比對並合併', en: { label: 'Compare and merge' } }, en: { title: `Possible duplicates: ${refs.length} memories about ${dup[0]}`, detail: 'These memories overlap. Merging them into one keeps Claude from getting confused when it reads them.' } }); }
  const secret = pick((m) => m.scope.kind === 'project' && /(PAT|token|金鑰|密碼|DB|資料庫)/i.test(m.description));
  if (secret) secret.body += EN_DATA ? '\n\nRead-only token: `' + 'gh' + 'p_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8' + '` (sample, not a real secret)' : '\n\n查詢用的權杖：`' + 'gh' + 'p_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8' + '`（範例，非真實金鑰）';
  if (secret) add({ code: 'H13', severity: 'high', title: '疑似含有金鑰，已暫停同步這個檔案', detail: '內文出現類似個人存取權杖（ghp_…）的字串。這個檔案只留在本機，不會推送到 GitHub。建議改成只記「金鑰存放在哪裡」。', refs: [secret.ref], pid: secret.scope.pid, fix: { action: 'edit', args: { ref: secret.ref, lines: [7] }, label: '移除金鑰', en: { label: 'Remove secret' } }, en: { title: 'Possible secret: syncing of this file is paused', detail: 'The text contains something that looks like a personal access token (ghp_…). This file stays on this computer and is not pushed to GitHub. Record only where the secret is stored instead.' } });
  if (EN_DATA) add({ code: 'H06', severity: 'high', title: '資料夾名稱碰撞：多個資料夾共用同一份 Claude Code 紀錄', detail: 'C:\\Users\\you\\Desktop\\Client A → Client A-k3fz；C:\\Users\\you\\Desktop\\Client.A → Client.A-7qma。', refs: ['C--Users-you-Desktop-Client-A'], fix: { action: 'rename-collisions', args: { paths: ['C:\\Users\\you\\Desktop\\Client A', 'C:\\Users\\you\\Desktop\\Client.A'] }, label: '依命名規則改名', en: { label: 'Rename by naming rule' } }, en: { title: 'Folder name collision: several folders share one Claude Code history', detail: 'C:\\Users\\you\\Desktop\\Client A → Client A-k3fz; C:\\Users\\you\\Desktop\\Client.A → Client.A-7qma. Claude Code replaces spaces and symbols with "-", so these folders encode the same as Client-A (C--Users-you-Desktop-Client-A). Adding a 4-character code to the original name keeps them apart; the folders are rebound, old paths in your memories are updated, and the whole batch can be undone. Conversations from before the rename will not appear in the /resume list.' } });
  else add({ code: 'H06', severity: 'high', title: '資料夾名稱碰撞：多個資料夾共用同一份 Claude Code 紀錄', detail: 'C:\\Users\\you\\Desktop\\甲方專案 → 甲方專案-k3fz；C:\\Users\\you\\Desktop\\乙方專案 → 乙方專案-7qma。Claude Code 把中文與符號都換成「-」，這些資料夾與 丙方設計 編碼相同（C--Users-you-Desktop-----）。依命名規則在原名後加 4 碼代號即可分開；改名後重新綁定、記憶裡的舊路徑一併更新，可以整批還原。改名前的對話不會出現在 /resume 清單。', refs: ['C--Users-you-Desktop-----'], fix: { action: 'rename-collisions', args: { paths: ['C:\\Users\\you\\Desktop\\甲方專案', 'C:\\Users\\you\\Desktop\\乙方專案'] }, label: '依命名規則改名', en: { label: 'Rename by naming rule' } }, en: { title: 'Folder name collision: several folders share one Claude Code history', detail: 'C:\\Users\\you\\Desktop\\甲方專案 → 甲方專案-k3fz; C:\\Users\\you\\Desktop\\乙方專案 → 乙方專案-7qma. Claude Code replaces Chinese characters and symbols with "-", so these folders encode the same as 丙方設計 (C--Users-you-Desktop-----). Adding a 4-character code to the original name keeps them apart; the folders are rebound, old paths in your memories are updated, and the whole batch can be undone. Conversations from before the rename will not appear in the /resume list.' } });
  const pathy = pick((m) => m.scope.kind === 'project' && /[A-Z]:\\/.test(m.description));
  if (pathy) add({ code: 'H08', severity: 'medium', title: '專案記憶裡有本機路徑', detail: '說明中出現這台電腦的磁碟路徑，另一台電腦的路徑可能不同。路徑部分適合改成單機記憶。', refs: [pathy.ref], pid: pathy.scope.pid, fix: { action: 'move', args: { ref: pathy.ref, scope: { kind: 'machine', mid: self.id } }, label: '改為單機記憶', en: { label: 'Make it a machine memory' } }, en: { title: 'Local path in a project memory', detail: 'The description contains a disk path on this computer; the path may differ on your other computers. The path part fits better in a machine memory.' } });
  for (let i = 0; i < 2; i++) {
    const m = pick((x) => x.scope.kind === 'project' && x.type === 'feedback');
    if (m) add({ code: 'H09', severity: 'low', title: '這筆回饋可能適用所有專案', detail: `「${m.description.slice(0, 48)}…」看起來是你的工作習慣，不只屬於「${projectName(m.scope.pid)}」。升級為全域後，每個專案都看得到。`, refs: [m.ref], pid: m.scope.pid, fix: { action: 'move', args: { ref: m.ref, scope: { kind: 'global' } }, label: '升級為全域', en: { label: 'Make it global' } }, en: { title: 'This feedback may apply to every project', detail: `"${m.description.slice(0, 48)}…" looks like one of your working habits, not something specific to "${projectName(m.scope.pid)}". Make it global so every project sees it.` } });
  }
  const stale = [...memories].filter((m) => !used.has(m.ref)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
  if (stale) { used.add(stale.ref); add({ code: 'H11', severity: 'low', title: '可能過時', detail: '超過 90 天沒有更新，所屬專案也很久沒開過。封存後不再出現在索引裡，需要時可以還原。', refs: [stale.ref], fix: { action: 'remove', args: { ref: stale.ref }, label: '封存（可從歷史還原）', en: { label: 'Archive (restorable from history)' } }, en: { title: 'Possibly outdated', detail: 'Not updated for more than 90 days, and its project has not been opened for a long time. Once archived it no longer appears in the index; you can restore it when needed.' } }); }
  // 1.4.0：建議回顧對話（H20）、待你確認的寫入（H23）
  const p0 = projects[0];
  if (p0) add({ code: 'H20', severity: 'low', title: `建議回顧「${p0.name}」的對話`, detail: '4 個對話還沒回顧，最早的一個 5 天後會被 Claude Code 清除（保留 30 天）；2 筆容易過時的記憶超過 30 天沒確認。回顧時 Claude 會拿對話紀錄驗證這個專案的記憶、補上漏記的事，所有建議都由你在網頁逐項決定。', refs: [`projects/${p0.pid}`], pid: p0.pid, fix: { action: 'open-dream', args: { pid: p0.pid }, label: '交給 Claude 回顧', en: { label: 'Ask Claude to review' } }, en: { title: `Review the conversations for "${p0.name}"`, detail: '4 conversations have not been reviewed, and the oldest will be deleted by Claude Code in 5 days (kept for 30 days); 2 memories that go out of date easily have not been checked in over 30 days. Claude checks this project\'s memories against the conversations and adds what was missed; you decide on every suggestion in the dashboard.' } });
  add({ code: 'H23', severity: 'low', title: '2 筆每次對話都會載入的內容還沒經過你確認', detail: 'lint-before-commit、meeting-notes-format。這些是 Claude 新增或修改的全域記憶、單機記憶或核心準則，會在每個專案的每次對話被讀到；看一下內容是否正確。', refs: ['global/lint-before-commit.md', 'global/meeting-notes-format.md'], fix: { action: 'open-review', args: {}, label: '檢視與確認', en: { label: 'Review and confirm' } }, en: { title: '2 items that load in every conversation have not been reviewed', detail: 'lint-before-commit, meeting-notes-format. Claude added or changed these global memories, machine memories, or core rules, and they are read in every conversation in every project. Check that they are correct.' } });
  // 2.0.0：疑似同一個專案的兩個代號（H34，修正是 link-projects），與 app/src/core/health.mjs 相同的文字
  const others = projects.filter((p) => p.pid !== p0?.pid && p.pid !== TIDY_PID);
  const [pTo, pFrom] = others.length >= 2 ? others : projects;
  if (pTo && pFrom) {
    const [nf, nt] = [pFrom.name, pTo.name];
    const folder = `C:\\Users\\you\\Desktop\\${EN_DATA ? 'old-copy' : '舊的副本'}`;
    add({ code: 'H34', severity: 'medium', title: `「${nf}」可能和「${nt}」是同一個專案`,
      detail: `依據：兩個專案記錄的 git 遠端完全相同（刻意分開的兩份 clone 也會這樣）。「${nf}」：這台的資料夾 ${folder}，2 筆記憶。「${nt}」：其他電腦 1 台有綁定，${pTo.counts.memories} 筆記憶。風險：同一個樣板或 fork 出來的專案也會符合這個條件；合併會把「${nf}」的記憶搬進「${nt}」，這台電腦上「${nf}」的資料夾之後寫的記憶也會進「${nt}」，兩個其實不同的專案就混在一起了。可以還原，但還原只會復原記憶庫與這台電腦的綁定、記憶連結，其他電腦要各自檢查；不確定是同一個專案就不要合併。`,
      refs: [`projects/${pFrom.pid}`, `projects/${pTo.pid}`], pid: pFrom.pid,
      fix: { action: 'link-projects', args: { from: pFrom.pid, to: pTo.pid }, label: `合併到「${nt}」`, en: { label: `Merge into "${nt}"` } },
      en: { title: `"${nf}" may be the same project as "${nt}"`, detail: `Basis: Both projects record exactly the same git remotes (two clones kept apart on purpose look like this too). "${nf}": folder on this computer: ${folder}; 2 memories. "${nt}": not bound on this computer; bound on 1 other computer; ${pTo.counts.memories} memories. Risk: projects made from the same template or fork also match this; merging moves the memories of "${nf}" into "${nt}", and memories written later in the folder of "${nf}" on this computer go into "${nt}" too, so two projects that are really different get mixed together. It can be undone, but the undo restores only the vault and this computer's bindings and memory links; check the other computers yourself. If you are not sure they are the same project, do not merge them.` } });
  }
  // H35：全域索引被永遠列出的記憶占滿（只提醒，沒有一鍵修正）
  add({ code: 'H35', severity: 'medium', title: '全域記憶的索引被永遠列出的記憶占滿',
    detail: '全域記憶索引的預算是 40 筆，目前有 42 筆永遠列出（釘選，或類型是 feedback／user），預算已經用完，其他類型的記憶（包括剛寫的）一筆都列不進索引。建議檢視其中哪些可以取消釘選或封存。', refs: ['global/INDEX.md'],
    en: { title: 'The index for global memory is full of always-listed memories', detail: 'The index budget for global memory is 40 memories, and 42 memories are always listed (pinned, or of type feedback/user). The budget is used up, so no memory of any other type (including newly written ones) fits in the index. Review which of them can be unpinned or archived.' } });
  add({ code: 'H05', severity: 'medium', title: '有 1 筆記憶還沒收編', detail: '這個資料夾在綁定生效前的那次對話裡寫了新記憶，還留在 Claude Code 的預設位置。收編後會複製進 vault，原檔保留到確認為止。', refs: ['~/.claude/projects/C--Users-you-Desktop-example/memory/new-note.md'], fix: { action: 'sweep', args: { encoded: 'C--Users-you-Desktop-example' }, label: '收編到 Engram', en: { label: 'Adopt into Engram' } }, en: { title: '1 memory has not been adopted yet', detail: 'This folder wrote a new memory in a conversation before its binding took effect, so it is still in the Claude Code default location. Adopting copies it into the vault; the original stays until you confirm.' } });
  for (const f of findings) {
    for (const r of f.refs) { const m = byRef(r); if (m) m.findings.push(f.code); }
    if (f.pid) { const p = projects.find((x) => x.pid === f.pid); if (p) p.counts.findings++; }
  }
})();

// ── 衝突（合成內容） ─────────────────────────────────
const conflictTarget = memories.find((m) => m.scope.kind === 'project' && !m.findings.length) || memories[0];
const BASE_TEXT = EN_DATA
  ? 'Database connection settings for the test environment:\n\n- Host: `db-test.internal`, port 5432\n- Connection timeout 10 seconds\n\n**How to apply:** Make sure the VPN is connected before running integration tests.'
  : '測試環境的資料庫連線設定：\n\n- 主機：`db-test.internal`，連接埠 5432\n- 連線逾時 10 秒\n\n**How to apply:** 跑整合測試前先確認 VPN 已連線。';
const TIMEOUT = EN_DATA ? ['Connection timeout 10 seconds', 'Connection timeout 30 seconds (the office network is slow)', 'Connection timeout 20 seconds, retry 3 times on failure'] : ['連線逾時 10 秒', '連線逾時 30 秒（公司網路較慢）', '連線逾時 20 秒，失敗時重試 3 次'];
const conflicts = conflictTarget ? [{
  id: 'cf_20261022T0912_k3m1', ref: conflictTarget.ref, kind: 'content', createdAt: minutesAgo(29),
  summary: '兩台電腦都改了「連線逾時」這一行。這台改成 30 秒，第二台改成 20 秒並補了重試次數。',
  en: { summary: 'Both computers changed the "connection timeout" line. This one changed it to 30 seconds; the other changed it to 20 seconds and added a retry count.' },
  base: BASE_TEXT,
  ours: BASE_TEXT.replace(TIMEOUT[0], TIMEOUT[1]),
  theirs: BASE_TEXT.replace(TIMEOUT[0], TIMEOUT[2]),
  otherMachine: other.label,
}] : [];
// 2.0.0：同步自動修復留下的衝突（by: 'heal'，與 app/src/core/heal.mjs 相同）：這台的版本疑似含金鑰被扣住，對方也改了這個檔案
// 這台被扣住的檔案從沒同步過，記憶清單裡不一定有它；ref 用合成的名稱
{
  const healRef = 'global/staging-api-account.md';
  const HEAL_BASE = EN_DATA ? 'Staging API test account: qa-api-01\n\n**How to apply:** Use it only on staging.' : '測試環境 API 的測試帳號：qa-api-01\n\n**How to apply:** 只在測試環境使用。';
  conflicts.push({
    id: 'cf_20261121T0204_h8p2', ref: healRef, kind: 'content', createdAt: minutesAgo(95), by: 'heal',
    summary: `${healRef} 的本機版本疑似含有金鑰，被扣住沒有同步；另一台電腦也修改了這個檔案，對方的版本保留在這裡。這裡的本機版本已遮蔽金鑰，原檔仍在這台電腦`,
    en: { summary: `This computer's version of ${healRef} may contain a secret and is withheld from sync, and the other computer also modified the file, so its version is kept here. The local version here has its secrets masked; the original file stays on this computer` },
    base: HEAL_BASE,
    ours: HEAL_BASE.replace(/(qa-api-01)/, EN_DATA ? '$1 (token: ‹redacted: GitHub personal access token›)' : '$1（權杖：‹已遮蔽：GitHub 個人存取權杖›）'),
    theirs: HEAL_BASE.replace('qa-api-01', 'qa-api-02'),
    otherMachine: other.label,
  });
}
// 2.0.0 第三輪審查 R4：環境設定檔的衝突紀錄（與 app/src/core/sync.mjs、conflicts.mjs 相同）：兩台都改了同一個環境變數的值，
// 帶 choices（只能選其中一邊）；目前的檔案是 ours 的值。護欄規則檔（guardrails/rules.json）的紀錄形狀相同。
// 第四輪審查 F-01：後端依「現在看的這台」把 ours／theirs 對調好，附上 view、sides、choiceLabels（與 core/conflicts.mjs 的 jsonView 相同）；
// 說明不寫「這台／對方」。展示版預設是 view: 'other'（這筆是另一台電腦記下的）；?conflict=recorder｜third｜legacy 看其他三種觀點
const CONFLICT_VIEW = ['recorder', 'third', 'legacy'].includes(VARIANT.conflict) ? VARIANT.conflict : 'other';
{
  const profile = (timeout) => `${JSON.stringify({ v: 1, env: { BASH_DEFAULT_TIMEOUT_MS: timeout, BASH_MAX_OUTPUT_LENGTH: '60000' }, settings: { cleanupPeriodDays: 60 }, skills: [], plugins: [], updatedAt: minutesAgo(60 * 20), by: other.id }, null, 2)}\n`;
  const third = { id: 'laptop-4k9d', label: EN_DATA ? 'Travel laptop' : '出差筆電' };
  const mach = (m) => ({ machine: m.id, label: m.label });
  const view = CONFLICT_VIEW;
  // recorder、other：ours 是這台的版本、theirs 是另一台的版本；third：ours＝記下紀錄的那台、theirs＝另一台（兩邊都不是這台）
  const sides = view === 'third' ? { ours: mach(other), theirs: mach(third) } : view === 'legacy' ? { ours: { machine: null, label: null }, theirs: { machine: null, label: null } } : { ours: mach(self), theirs: mach(other) };
  const texts = { ours: profile('900000'), theirs: profile(view === 'third' ? '1500000' : '1200000') };
  const labels = view === 'legacy'
    ? { zh: { ours: '維持目前的值，只移除紀錄' }, en: { ours: 'Keep the current value and only remove the record' } }
    : view === 'third'
      ? { zh: { ours: `用 ${sides.ours.label} 的版本`, theirs: `用 ${sides.theirs.label} 的版本` }, en: { ours: `Use ${sides.ours.label}'s version`, theirs: `Use ${sides.theirs.label}'s version` } }
      : { zh: { ours: `保留這台（${sides.ours.label}）的版本`, theirs: `改用另一台（${sides.theirs.label}）的版本` }, en: { ours: `Keep this computer's (${sides.ours.label}) version`, theirs: `Use the other computer's (${sides.theirs.label}) version` } };
  const summary = view === 'legacy'
    // 舊版留下的紀錄（沒有 recordedOn）：說明還是舊的說法
    ? { zh: '兩台電腦都改了環境設定檔的 BASH_DEFAULT_TIMEOUT_MS，已留較新的那一邊的值；兩個版本都在這裡。可以選「改用對方的版本」或「保留這台的版本」（兩者都保留與手動合併不適用）', en: 'Both computers changed BASH_DEFAULT_TIMEOUT_MS in the environment profile; the newer value was kept and both versions are here. Choose "use theirs" or "keep this computer\'s version" (keeping both or merging by hand does not apply)' }
    : { zh: '兩台電腦都改了環境設定檔的 BASH_DEFAULT_TIMEOUT_MS，已留較新的那一邊的值；兩個版本都在這裡，處理時選要用哪一邊的值（兩者都保留與手動合併不適用）', en: 'Both computers changed BASH_DEFAULT_TIMEOUT_MS in the environment profile; the newer value was kept and both versions are here. Choose which side\'s value to use (keeping both or merging by hand does not apply)' };
  conflicts.push({
    id: 'cf_20261121T0733_e4q7', ref: 'env/profile.json', kind: 'content', createdAt: minutesAgo(40),
    choices: view === 'legacy' ? ['ours'] : ['theirs', 'ours'], view, sides, choiceLabels: labels.zh,
    summary: summary.zh, en: { summary: summary.en, choiceLabels: labels.en },
    base: profile('600000'), ours: texts.ours, theirs: texts.theirs,
    ...(view === 'recorder' || view === 'other' ? { otherMachine: sides.theirs.label } : {}),
  });
}

// ── 歷史 ─────────────────────────────────────────────
const commits = [];
(function seedCommits() {
  const recent = [...memories].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);
  const push = (minutes, machine, act, refs, message, undoable = true) => commits.push({ sha: sha(), at: minutesAgo(minutes), machine, action: act, refs, message, undoable });
  push(4, self.id, 'sync', [], `merge origin/main（${other.label}：+1 ~2）`, false);
  push(29, self.id, 'conflict', conflictTarget ? [conflictTarget.ref] : [], '隔離衝突 cf_20261022T0912_k3m1，保留本機版本', false);
  push(52, other.id, 'autosave', recent.slice(0, 2).map((m) => m.ref), 'autosave +1 ~1 −0');
  push(130, self.id, 'move', recent.slice(2, 3).map((m) => m.ref), '升級為全域 ← 專案');
  push(260, self.id, 'autosave', recent.slice(3, 5).map((m) => m.ref), 'autosave +0 ~2 −0');
  push(60 * 20, other.id, 'merge', recent.slice(5, 6).map((m) => m.ref), `合併 2 → ${recent[5]?.ref ?? 'global/…'}`);
  push(60 * 26, self.id, 'import', [], '匯入既有記憶：73 筆 → 64 筆（略過 9 筆重複），還原點 engram-import-20261021', true);
  push(60 * 26 + 3, self.id, 'init', [], '初始化 vault', false);
})();

// ── 每日活動（依記憶的更新時間統計） ─────────────────────
function activity(days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(NOW - i * 864e5);
    const key = d.toISOString().slice(0, 10);
    const added = memories.filter((m) => m.updatedAt.slice(0, 10) === key).length;
    const changed = (d.getDate() * 7) % 5 === 0 ? 2 : (d.getDate() % 3 === 0 ? 1 : 0);
    out.push({ date: key, added, changed, removed: d.getDate() % 11 === 0 ? 1 : 0 });
  }
  return out;
}

// ── 常駐程式與排程 ───────────────────────────────────
const at0930 = (() => { const d = new Date(NOW); d.setHours(9, 30, 0, 0); if (d.getTime() > NOW) d.setDate(d.getDate() - 1); return d; })();
const lastHealth = at0930.toISOString();
const nextHealth = new Date(at0930.getTime() + 864e5).toISOString();
const jobs = [
  { id: 'sync', label: '背景同步', schedule: '每 10 分鐘，睡眠恢復後立即補跑', en: { label: 'Background sync', schedule: 'Every 10 minutes; runs right away after the computer wakes up' }, enabled: true, nextRunAt: minutesLater(6), lastRunAt: minutesAgo(4), lastResult: { ok: true, ms: 1840, note: '拉取 3 個變更，推送 1 個', en: { note: 'Pulled 3 changes, pushed 1' } } },
  { id: 'watch', label: '檔案監看', schedule: 'vault 有變更且安靜 30 秒後做本機 commit', en: { label: 'File watcher', schedule: 'Commits locally after the vault changes and stays quiet for 30 seconds' }, enabled: true, nextRunAt: null, lastRunAt: minutesAgo(52), lastResult: { ok: true, ms: 120, note: 'autosave +1 ~1' } },
  { id: 'health', label: '健康檢查', schedule: '每天 09:30；錯過時在啟動後補跑', en: { label: 'Health check', schedule: 'Daily at 09:30; runs after startup if missed' }, enabled: true, nextRunAt: nextHealth, lastRunAt: lastHealth, lastResult: { ok: true, ms: 412, note: '發現 2 項高、4 項中、3 項低', en: { note: 'Found 2 high, 4 medium, 3 low' } } },
  { id: 'probe', label: '相容性探測', schedule: 'Claude Code 改版時，或 Engram 更新改變了探測的判定方式時；會用你的 Claude 額度跑 6 次 Haiku 小測試（約 3 萬 token／次）', en: { label: 'Compatibility probe', schedule: 'When Claude Code is updated or Engram changes how the probe judges results; runs 6 small Haiku tests on your Claude usage (about 30k tokens each)' }, enabled: true, nextRunAt: null, lastRunAt: minutesAgo(60 * 4), lastResult: VARIANT.probe === 'fail' ? { ok: false, ms: 7410, note: 'C3 未通過（Claude Code 2.1.307）；已暫停 junction 綁定', en: { note: 'C3 failed (Claude Code 2.1.307); junction binding paused' } } : { ok: true, ms: 6230, note: '7 項全部通過（Claude Code 2.1.306）', en: { note: 'All 7 passed (Claude Code 2.1.306)' } } },
  { id: 'curate', label: '自動駕駛', schedule: '開啟後每天一次，在電腦閒置 20 分鐘以上時執行（超過 2 天沒執行就直接執行）', en: { label: 'Autopilot', schedule: 'Once a day when turned on, while the computer has been idle for 20+ minutes (runs anyway if it has not run for 2 days)' }, enabled: false, nextRunAt: null, lastRunAt: null, lastResult: null },
];
const probe = {
  at: minutesAgo(60 * 4), claudeVersion: VARIANT.probe === 'fail' ? '2.1.307' : '2.1.306', ok: VARIANT.probe !== 'fail',
  // 與 app/src/cli/probe/contracts.mjs 相同的契約；?probe=fail 模擬 C3（junction 寫入被詢問權限）失敗
  checks: [
    ['C1', '從資料夾根目錄啟動時，settings.local.json 的 autoMemoryDirectory 會生效（撞名資料夾的備援）', 'Started from the folder root, autoMemoryDirectory in settings.local.json takes effect (fallback for colliding folders)'],
    ['C2', '從 git 子資料夾啟動時，記憶目錄仍是 repo 根目錄的編碼資料夾（junction 綁定的前提）', 'Started from a git subfolder, the memory folder is still the encoded folder of the repo root (required for junction binding)'],
    ['C3', '透過 junction 寫入記憶：檔案落在 junction 目標，MEMORY.md 照常更新，沒有權限提示', 'Writing memories through a junction: files land in the junction target, MEMORY.md updates as usual, no permission prompt'],
    ['C4', 'MEMORY.md 會載入上下文；記錄它在 SessionStart hook 之前或之後讀入（正規化不放在 SessionStart，兩種順序都相容）', 'MEMORY.md is loaded into the context; records whether it is read before or after the SessionStart hook (normalization does not run in SessionStart, so either order works)'],
    ['C5', '寫入時 frontmatter 的頂層自訂欄位會被搬到 metadata 底下（解析器必須兩處都讀）', 'On write, custom top-level frontmatter fields are moved under metadata (the parser must read both)'],
    ['C6', 'SessionStart 的 additionalContext 會出現在模型上下文（動態內容的前提）', 'SessionStart additionalContext appears in the model context (required for dynamic content)'],
    ['C7', '執行環境把 junction 判定為 symlink（Claude Code 的清理流程因此會略過它）', 'The runtime treats junctions as symlinks (so Claude Code cleanup skips them)'],
  ].map(([id, label, labelEn]) => {
    const failed = VARIANT.probe === 'fail' && id === 'C3';
    return { id, label, ok: !failed, detail: failed ? '透過 junction 寫入記憶時被要求權限（Claude Code 2.1.307，權限模式 auto）' : '', en: { label: labelEn, detail: failed ? 'Writing a memory through a junction asked for permission (Claude Code 2.1.307, permission mode auto)' : '' } };
  }),
};
// 自動駕駛（1.5.0）：排程工作 curate 的狀態跟著下方的展示狀態走
const curateJob = () => {
  const on = settings.autopilot === 'on';
  const last = apRuns.find((r) => r.status !== 'running');
  const sm = last?.summary;
  const note = sm ? (EN_DATA ? `Made ${sm.changes} changes${sm.rejected ? `; ${sm.rejected} suggestions not carried out` : ''}` : `處理 ${sm.changes} 項${sm.rejected ? `、${sm.rejected} 項建議沒有執行` : ''}`) : '';
  return {
    enabled: on, nextRunAt: on && !apRunning ? minutesLater(60 * 15) : null, lastRunAt: last?.startedAt ?? null,
    lastResult: last ? { ok: last.status === 'done', ms: Math.max(1000, Date.parse(last.endedAt ?? last.startedAt) - Date.parse(last.startedAt)), note, en: { note: `Made ${sm?.changes ?? 0} changes${sm?.rejected ? `; ${sm.rejected} suggestions not carried out` : ''}` } } : null,
  };
};
const agentInfo = () => ({
  pid: 18244, version: '2.0.0', startedAt: minutesAgo(60 * 9 + 12), port: 4777, claudeVersion: VARIANT.probe === 'fail' ? '2.1.307' : '2.1.306', paused: VARIANT.probe === 'fail',
  logonTask: { installed: true, state: 'running', launcher: 'wscript', lastRunAt: minutesAgo(60 * 9 + 12) },
  jobs: clone(jobs).map((j) => (j.id === 'curate' ? { ...j, ...curateJob() } : j)), probe: clone(probe),
});
const logs = [
  [4, 'info', 'sync', '同步完成：拉取 3、推送 1，用時 1.8 秒'],
  [4, 'info', 'sync', 'fetch origin（github.com/demo/engram-vault）'],
  [29, 'warn', 'merge', `內容衝突：${conflictTarget?.ref}，已保留本機版本並隔離對方版本`],
  [52, 'info', 'watch', 'autosave +1 ~1 −0'],
  [60 * 2, 'info', 'hook', `SessionStart（${projects[0]?.name ?? '範例專案'}）注入 612 字元，用時 148 ms`],
  [60 * 2, 'info', 'hook', 'InstructionsLoaded 記錄 5 個檔案'],
  [60 * 3, 'warn', 'sync', 'fetch 逾時（20 秒），可能是網路不穩，10 分鐘後重試'],
  [60 * 4, 'info', 'probe', '相容性探測 9/9 通過（Claude Code 2.1.306）'],
  [60 * 9, 'info', 'agent', '常駐程式啟動，連接埠 4777（登入工作，wscript 啟動器）'],
].map(([m, level, src, msg]) => ({ at: minutesAgo(m), level, src, msg }))
  .concat([{ at: lastHealth, level: 'info', src: 'health', msg: '健康檢查完成：高 2、中 4、低 3' }])
  .sort((a, b) => b.at.localeCompare(a.at));

const loadedRecord = () => {
  const lp = [...projects].sort((a, b) => b.counts.memories - a.counts.memories)[0];
  return {
    sessionId: '7d1c2a9e-4b6f-4e1a-9a52-0c7b3f1e2d44', at: minutesAgo(60 * 2), cwd: lp?.paths?.[self.id]?.path || '', pid: lp?.pid,
    files: [
      { path: 'C:\\Users\\you\\.claude\\CLAUDE.md', kind: 'user', bytes: 2412, lines: 58, loadReason: 'session_start' },
      { path: 'C:\\Users\\you\\.engram\\vault\\core\\CORE.md', kind: 'import', bytes: 4180, lines: 71, loadReason: 'include', parent: 'C:\\Users\\you\\.claude\\CLAUDE.md' },
      { path: 'C:\\Users\\you\\.engram\\vault\\global\\INDEX.md', kind: 'import', bytes: 1630, lines: 12, loadReason: 'include', parent: 'C:\\Users\\you\\.engram\\vault\\core\\CORE.md' },
      { path: `C:\\Users\\you\\.engram\\vault\\machines\\${self.id}\\INDEX.md`, kind: 'import', bytes: 1290, lines: 13, loadReason: 'include', parent: 'C:\\Users\\you\\.claude\\CLAUDE.md' },
      { path: `C:\\Users\\you\\.engram\\vault\\projects\\${lp?.pid}\\memory\\MEMORY.md`, kind: 'memory-index', bytes: lp?.index?.bytes || 1800, lines: lp?.index?.lines || 13, loadReason: 'session_start' },
    ],
  };
};

function statusReport() {
  const counts = { global: 0, projects: projects.filter((p) => !p.archived).length, projectMemories: 0, machine: 0, total: memories.length };
  for (const m of memories) {
    if (m.scope.kind === 'global') counts.global++;
    else if (m.scope.kind === 'machine') counts.machine++;
    else counts.projectMemories++;
  }
  const f = { high: 0, medium: 0, low: 0 };
  for (const x of findings) if (f[x.severity] != null) f[x.severity]++;
  return {
    machine: self,
    vault: { path: 'C:\\Users\\you\\.engram\\vault', remote: 'github.com/demo/engram-vault', branch: 'main', head: commits[0]?.sha },
    // 2.0.0：環境設定的技能檔與護欄規則也會同步，疑似含金鑰時一樣只留在這台（不是記憶）
    sync: { ...sync, held: [...findings.filter((x) => x.code === 'H13').map((x) => ({ ref: x.refs[0], reason: 'secret' })), { ref: 'env/skills/meeting-summary/template.md', reason: 'secret' }, { ref: 'guardrails/rules.json', reason: 'secret' }] },
    counts,
    inbox: { conflicts: conflicts.length, findings: f },
    // 2.0.0 混版相容：還有舊版的電腦時索引照舊版產生（?compat=on 看相容模式開著的畫面）
    indexCompat: V2.indexCompat(),
    devices: [
      { id: self.id, label: self.label, lastSeenAt: new Date().toISOString(), lastSyncAt: sync.lastSuccessAt, engramVersion: '2.0.0', isSelf: true },
      VARIANT.stale
        ? { id: other.id, label: other.label, lastSeenAt: minutesAgo(60 * 24 * 9), lastSyncAt: minutesAgo(60 * 24 * 9), engramVersion: V2.indexCompat().active ? '1.6.0' : '2.0.0', isSelf: false }
        : { id: other.id, label: other.label, lastSeenAt: minutesAgo(52), lastSyncAt: minutesAgo(52), engramVersion: V2.indexCompat().active ? '1.6.0' : '2.0.0', isSelf: false },
    ],
    agent: { paused: VARIANT.probe === 'fail', probe: { ok: probe.ok, failed: probe.checks.filter((c) => !c.ok).map((c) => c.id) } },
    tidy: tidySummary(),
  };
}

function summary(m) {
  const { body, sourceProject, ...rest } = m;
  return clone(rest);
}

function filterMemories(f = {}) {
  let list = memories;
  if (f.scope === 'global') list = list.filter((m) => m.scope.kind === 'global');
  else if (f.scope?.startsWith('project:')) list = list.filter((m) => m.scope.kind === 'project' && m.scope.pid === f.scope.slice(8));
  else if (f.scope?.startsWith('machine:')) list = list.filter((m) => m.scope.kind === 'machine' && m.scope.mid === f.scope.slice(8));
  if (f.type) list = list.filter((m) => m.type === f.type);
  if (f.q) {
    const q = f.q.toLowerCase();
    list = list.filter((m) => `${m.name} ${m.description} ${m.body}`.toLowerCase().includes(q));
  }
  const sort = f.sort || 'updated';
  list = [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? b.size - a.size : b.updatedAt.localeCompare(a.updatedAt)));
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  return list.map(summary);
}

function moveMem(m, scope) {
  const prev = { scope: m.scope, ref: m.ref };
  if (m.scope.kind === 'project') { const p = projects.find((x) => x.pid === m.scope.pid); if (p) p.counts.memories--; }
  m.scope = scope;
  m.ref = refFor(scope, m.name);
  if (scope.kind === 'project') { const p = projects.find((x) => x.pid === scope.pid); if (p) p.counts.memories++; }
  return prev;
}

function dropFinding(id) {
  const i = findings.findIndex((f) => f.id === id);
  if (i < 0) return null;
  const [f] = findings.splice(i, 1);
  for (const r of f.refs) { const m = byRef(r); if (m) m.findings = m.findings.filter((c) => c !== f.code); }
  return f;
}

// ── 2.0.0：保留區、環境、護欄、情境召回、自動更新、每週摘要（demo-v2.js） ─────
const V2 = createV2Demo({
  en: EN_DATA, now: NOW, self, other, pid: TIDY_PID, variant: VARIANT, settings, rawOf, emit, projectName,
  findMemory: byRef,
  addMemory: (m) => {
    memories.push(m);
    if (m.scope.kind === 'project') { const p = projects.find((x) => x.pid === m.scope.pid); if (p) p.counts.memories++; }
  },
  addTidyRecord: (rec) => { tidyRecords = [rec, ...tidyRecords]; emit('tidy', null); },
});

// ── API ─────────────────────────────────────────────
export const demoApi = {
  ...V2.api,
  isDemo: true,
  async status() {
    await wait(80);
    if (VARIANT.agentdown) throw Object.assign(new Error('連不到 Engram 常駐程式'), { code: 'E_AGENT_DOWN', hint: '', en: { message: 'Cannot reach the Engram agent' } });
    return statusReport();
  },
  async activity(days = 30) { await wait(60); return activity(days); },
  async memories(f) { await wait(90); return filterMemories(f); },
  async memory(ref) {
    await wait(60);
    const m = byRef(ref);
    if (!m) throw Object.assign(new Error('找不到這筆記憶'), { code: 'E_NOT_FOUND', en: { message: 'Memory not found' } });
    return { ...summary(m), frontmatter: frontmatterOf(m), body: m.body, raw: rawOf(m), path: `C:\\Users\\you\\.engram\\vault\\${m.ref.replace(/\//g, '\\')}`, history: commits.filter((c) => c.refs.includes(ref)).slice(0, 5) };
  },
  async writeMemoryRaw(ref, raw) {
    await wait(120);
    const m = byRef(ref);
    const prev = { body: m.body, updatedAt: m.updatedAt };
    m.body = raw.replace(/^---[\s\S]*?\n---\n?/, ''); m.updatedAt = new Date().toISOString();
    return action(`編輯 ${m.ref}`, [m.ref], () => Object.assign(m, prev));
  },
  async writeMemory(ref, frontmatter, body) {
    await wait(120);
    const m = byRef(ref);
    const prev = { body: m.body, description: m.description, updatedAt: m.updatedAt };
    m.body = body; m.description = frontmatter?.description ?? m.description; m.updatedAt = new Date().toISOString();
    return action(`編輯 ${m.ref}`, [m.ref], () => Object.assign(m, prev));
  },
  async moveMemory(ref, scope) {
    await wait(140);
    const m = byRef(ref);
    const prev = moveMem(m, scope);
    const label = scope.kind === 'global' ? '全域' : scope.kind === 'machine' ? '單機' : '專案';
    return action(`移到${label} ← ${prev.ref}`, [m.ref, prev.ref], () => moveMem(m, prev.scope));
  },
  async mergeMemories(refs, into, body) {
    await wait(160);
    const target = byRef(into);
    const removed = refs.filter((r) => r !== into).map((r) => memories.splice(memories.indexOf(byRef(r)), 1)[0]);
    const prevBody = target.body;
    target.body = body ?? target.body;
    return action(`合併 ${refs.length} → ${into}`, refs, () => { memories.push(...removed); target.body = prevBody; });
  },
  async removeMemory(ref) {
    await wait(100);
    const i = memories.findIndex((m) => m.ref === ref);
    const [m] = memories.splice(i, 1);
    trash.unshift({ ...m, removedAt: new Date().toISOString() });
    return action(`刪除 ${ref}`, [ref], () => { memories.splice(i, 0, m); trash.shift(); });
  },
  async restoreMemory(ref) {
    await wait(100);
    const i = trash.findIndex((m) => m.ref === ref);
    if (i >= 0) memories.push(trash.splice(i, 1)[0]);
    return action(`還原 ${ref}`, [ref]);
  },
  async pinMemory(ref, pinned) {
    await wait(80);
    const m = byRef(ref);
    m.pinned = pinned;
    return action(`${pinned ? '釘選' : '取消釘選'} ${ref}`, [ref], () => { m.pinned = !pinned; });
  },
  async search(q, limit = 20) {
    await wait(50);
    const ql = q.toLowerCase();
    return memories.filter((m) => `${m.name} ${m.description} ${m.body}`.toLowerCase().includes(ql)).slice(0, limit)
      .map((m) => ({ ref: m.ref, scope: m.scope, name: m.name, description: m.description, snippet: m.description, score: 1 }));
  },
  async projects() { await wait(90); return clone(projects); },
  async renameProject(pid, name) {
    await wait(100);
    const p = projects.find((x) => x.pid === pid);
    const prev = p.name; p.name = name;
    return action(`專案改名 ${prev} → ${name}`, [], () => { p.name = prev; });
  },
  async linkProjects(from, to) { await wait(150); return action(`連結專案 ${from} → ${to}`, []); },
  async bind(dir, opts) { await wait(150); pendingList = pendingList.filter((b) => b.path !== dir); emit('change', {}); return { dir, pid: opts?.pid, method: 'junction' }; },
  async pendingBinds() { await wait(60); return clone(pendingList); },
  async unbind() { await wait(100); return { ok: true }; },
  async findings() { await wait(80); return clone(findings); },
  async dismissFinding(id, until) {
    await wait(100);
    const f = dropFinding(id);
    return action(until ? `延後提醒 ${f?.code}` : `忽略 ${f?.code}`, f?.refs || [], () => { if (f) findings.push(f); });
  },
  async secretPreview(ref) {
    await wait(120);
    const m = byRef(ref);
    const re = /ghp_[A-Za-z0-9]{20,}/g;
    const lines = m.body.split('\n');
    const matches = lines.flatMap((l, i) => (re.test(l) ? [{ line: i + 1, kind: EN_DATA ? 'GitHub personal access token' : 'GitHub 個人存取權杖' }] : []));
    return { before: m.body, after: m.body.replace(re, REDACTED), matches };
  },
  async secretRedact(ref) {
    await wait(150);
    const m = byRef(ref);
    const prev = m.body;
    m.body = m.body.replace(/ghp_[A-Za-z0-9]{20,}/g, REDACTED);
    const f = findings.find((x) => x.code === 'H13' && x.refs.includes(ref));
    if (f) dropFinding(f.id);
    return action(`遮蔽金鑰 ${ref}`, [ref], () => { m.body = prev; if (f) findings.push(f); });
  },
  async secretAllow(ref) {
    await wait(100);
    const f = findings.find((x) => x.code === 'H13' && x.refs.includes(ref));
    if (f) dropFinding(f.id);
    return { ok: true };
  },
  async apply(fix) {
    await wait(220);
    const f = findings.find((x) => x.fix === fix || (x.fix && x.fix.action === fix.action && JSON.stringify(x.fix.args) === JSON.stringify(fix.args)));
    if (fix.action === 'move') {
      const m = byRef(fix.args.ref);
      const prev = moveMem(m, fix.args.scope);
      if (f) dropFinding(f.id);
      return action(`${fix.args.scope.kind === 'global' ? '升級為全域' : '改為單機'} ← ${prev.ref}`, [m.ref], () => { moveMem(m, prev.scope); if (f) findings.push(f); });
    }
    // 專案合併（H34）：還原時這台的資料夾重新接回原本的專案（與 app/src/core/history.mjs 的 realigned 相同）
    if (fix.action === 'link-projects') {
      if (f) dropFinding(f.id);
      return action(`link ${fix.args.from} → ${fix.args.to}`, [`projects/${fix.args.from}`, `projects/${fix.args.to}`], () => { if (f) findings.push(f); return { undoExtra: { realigned: [`C:\\Users\\you\\Desktop\\${EN_DATA ? 'old-copy' : '舊的副本'}`] } }; });
    }
    if (f) dropFinding(f.id);
    return action(`處理 ${f?.code || fix.action}`, f?.refs || [], () => { if (f) findings.push(f); });
  },
  async conflicts() { await wait(70); return clone(conflicts); },
  async resolveConflict(id, choice, body) {
    await wait(200);
    const i = conflicts.findIndex((c) => c.id === id);
    const only = conflicts[i]?.choices;
    // 設定檔的紀錄（choices）：兩者都保留與手動合併不適用，紀錄留著（與 app/src/core/conflicts.mjs 的 resolveJsonConflict 相同）
    if (only && (choice === 'both' || choice === 'manual')) {
      throw Object.assign(new Error('環境設定檔的衝突只能選「改用另一台的版本」或「保留這台的版本」'), {
        code: 'E_INVALID', hint: '「兩者都保留」與手動合併不適用；紀錄留著',
        en: { message: 'A conflict in the environment profile can only be resolved with "use the other computer\'s version" or "keep this computer\'s version"', hint: 'Keeping both or merging by hand does not apply; the record is kept' },
      });
    }
    // 沒有記下是哪台電腦記的舊紀錄（view: legacy）：不猜，只能維持目前的值、移除紀錄
    if (only && conflicts[i].view === 'legacy' && choice !== 'ours') {
      throw Object.assign(new Error('這筆環境設定檔的衝突紀錄沒有記下是哪台電腦記的，不能判斷哪一邊是這台的版本，所以不能改值'), {
        code: 'E_INVALID', hint: '看過兩個版本後需要的話自己改設定，再選「維持目前的值，只移除紀錄」',
        en: { message: 'This environment profile conflict does not say which computer recorded it, so it cannot tell which version is this computer\'s and will not change any value', hint: 'Look at both versions, change the setting yourself if needed, then choose "keep the current value and only remove the record"' },
      });
    }
    const [c] = conflicts.splice(i, 1);
    if (only) {
      const changeLabel = c.choiceLabels[choice];
      const res = action(`解決衝突：${changeLabel}`, [c.ref], () => conflicts.splice(i, 0, c));
      if (c.view === 'legacy') {
        return { ...res, ref: c.ref, changed: false, message: '沒有改任何值：這筆環境設定檔的衝突紀錄沒有記下是哪台電腦記的，只移除了紀錄。', en: { message: 'No value was changed: this environment profile conflict does not say which computer recorded it, so only the record was removed.' } };
      }
      // 目前的檔案是 ours 的值：改用另一邊的值才有變更；選 ours 不用改。選的那一邊怎麼稱呼依觀點（與 conflicts.mjs 的 said 相同）
      const said = c.view === 'third'
        ? { zh: { ours: `${c.sides.ours.label} 的版本`, theirs: `${c.sides.theirs.label} 的版本` }, en: { ours: `${c.sides.ours.label}'s version`, theirs: `${c.sides.theirs.label}'s version` } }
        : { zh: { ours: '這台的版本', theirs: '另一台的版本' }, en: { ours: "this computer's version", theirs: "the other computer's version" } };
      const changed = choice === 'theirs';
      return {
        ...res, ref: c.ref, changed,
        message: changed ? `已把環境設定檔的 BASH_DEFAULT_TIMEOUT_MS 改成${said.zh[choice]}的值（這台還沒核可過的值要核可之後才會套用）。` : `BASH_DEFAULT_TIMEOUT_MS 已經是${said.zh[choice]}的值，維持不變。`,
        en: { message: changed ? `Changed BASH_DEFAULT_TIMEOUT_MS in the environment profile to ${said.en[choice]} (a value this computer has not approved is applied only after you approve it).` : `BASH_DEFAULT_TIMEOUT_MS already had ${said.en[choice]}, so it was kept.` },
      };
    }
    const m = byRef(c.ref);
    if (m) m.body = choice === 'theirs' ? c.theirs : choice === 'manual' ? body : c.ours;
    const label = { ours: '保留這台的版本', theirs: '改用對方的版本', both: '兩者都保留', manual: '手動合併' }[choice];
    const res = action(`解決衝突：${label}`, [c.ref], () => conflicts.splice(i, 0, c));
    // 覆蓋沒進過 git 的原檔之前先備份（與 app/src/core/conflicts.mjs 相同，位置相對於 local/）
    if (c.by === 'heal' && (choice === 'theirs' || choice === 'manual')) res.backup = `backup/${new Date().toISOString().replace(/[-:.]/g, '')}/${c.ref}`;
    return res;
  },
  async history(f = {}) { await wait(80); return clone((f.ref ? commits.filter((c) => c.refs.includes(f.ref)) : commits).slice(0, f.limit || 50)); },
  async undo(s) {
    await wait(150);
    const fn = undoers.get(s);
    if (!fn) throw Object.assign(new Error('這個動作無法復原'), { code: 'E_INVALID', en: { message: 'This action cannot be undone' } });
    const extra = fn()?.undoExtra; undoers.delete(s);
    const c = commits.find((x) => x.sha === s); if (c) c.undoable = false;
    return { ...action(`復原 ${s}`, c?.refs || []), ...extra };
  },
  async collisions() { await wait(80); return { plan: [], history: [] }; },
  async collisionsUndo() { await wait(120); return { ok: true }; },
  async core() {
    await wait(70);
    const lines = coreText.split('\n').length;
    const bytes = new TextEncoder().encode(coreText).length;
    return {
      text: coreText, lines, bytes,
      chain: [
        { path: '~/.claude/CLAUDE.md', kind: 'user', lines: 58, bytes: 2412, depth: 0, note: '你的手寫準則＋Engram 管理區塊', en: { note: 'Your own guidelines + the Engram block' } },
        { path: '~/.engram/vault/core/CORE.md', kind: 'import', lines, bytes, depth: 1 },
        { path: '~/.engram/vault/global/INDEX.md', kind: 'import', lines: 12, bytes: 1630, depth: 2 },
        { path: `~/.engram/vault/machines/${self.id}/INDEX.md`, kind: 'import', lines: 13, bytes: 1290, depth: 1, isSelf: true },
      ],
    };
  },
  async writeCore(text) {
    await wait(140);
    const prev = coreText; coreText = text;
    return action('編輯 core/CORE.md', ['core/CORE.md'], () => { coreText = prev; });
  },
  async sync() {
    sync = { ...sync, state: 'syncing', lastAttemptAt: new Date().toISOString() };
    emit('sync', { phase: 'start' }); emit('status', null);
    setTimeout(() => {
      sync = { state: 'ok', lastSuccessAt: new Date().toISOString(), lastAttemptAt: new Date().toISOString(), ahead: 0, behind: 0 };
      commits.unshift({ sha: sha(), at: new Date().toISOString(), machine: self.id, action: 'sync', refs: [], message: 'push origin/main', undoable: false });
      jobs[0].lastRunAt = new Date().toISOString(); jobs[0].lastResult = { ok: true, ms: 1620, note: '已是最新，推送 0 個' };
      emit('sync', { phase: 'done', ok: true }); emit('status', null);
    }, 1600);
    return { started: true };
  },
  async loaded() { await wait(60); return loadedRecord(); },
  async agent() { await wait(70); return agentInfo(); },
  // ?plugin=missing 或 ?plugin=disabled 可以看到安裝引導
  async claudePlugin() {
    await wait(60);
    const state = ['missing', 'disabled'].includes(VARIANT.plugin) ? VARIANT.plugin : 'ready';
    const commands = state === 'ready' ? [] : state === 'disabled' ? ['claude plugin enable engram@engram-local'] : ['claude plugin marketplace add "C:\\Users\\you\\.engram\\app\\current"', 'claude plugin install engram@engram-local --scope user'];
    const skills = [
      { name: 'inbox', command: '/engram:inbox', argumentHint: '[卡片 id | 代碼，例如 H09]', description: '用 AI 整理 Engram 收件匣' },
      { name: 'tidy', command: '/engram:tidy', argumentHint: '<global | machine | project:<pid> | core | all | 記憶 ref> [補充說明]', description: '請 Claude 分析記憶並提出整理建議' },
      { name: 'tidy-apply', command: '/engram:tidy-apply', argumentHint: '<整理記錄 id>', description: '照你在記憶整理頁的決定執行' },
      { name: 'save', command: '/engram:save', argumentHint: '[要記住的事；省略時回顧整段對話]', description: '把這次對話裡值得長期記住的事存進 Engram' },
      { name: 'recall', command: '/engram:recall', argumentHint: '<主題或問題>', description: '從所有範圍找出相關的經驗' },
    ];
    return { state, plugin: 'engram@engram-local', commands, skills };
  },
  async runJob(id) {
    const j = jobs.find((x) => x.id === id);
    if (id === 'sync') return demoApi.sync();
    if (id === 'curate') { startDemoRun('manual'); return { started: true }; }
    setTimeout(() => { j.lastRunAt = new Date().toISOString(); j.lastResult = { ok: true, ms: 380, note: '手動執行完成' }; emit('job', { id }); }, 900);
    return { started: true };
  },
  async toggleJob(id, enabled) { await wait(80); if (id === 'curate') await demoApi.saveSettings({ autopilot: enabled ? 'on' : 'off' }); else jobs.find((x) => x.id === id).enabled = enabled; return agentInfo(); },
  async logs(f = {}) { await wait(60); return clone(f.level ? logs.filter((l) => l.level === f.level) : logs); },
  async importPlan() {
    await wait(500);
    // 展示「同一個專案」建議：已不存在的來源，若名稱與另一個仍存在的來源相同，就建議共用
    const loose = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9一-鿿]/g, '');
    const sources = RAW.plan.sources.map((src) => {
      if (src.exists) return src;
      const twin = RAW.plan.sources.find((o) => o.exists && o !== src && loose(o.target.name) === loose(src.target.name));
      return twin ? { ...src, suggestions: [{ kind: 'source', sameAs: `${twin.encoded}|${twin.resolvedPath}`, name: twin.target.name, path: twin.resolvedPath, reason: `名稱與這次匯入的 ${twin.resolvedPath} 相同`, en: { reason: `Same name as ${twin.resolvedPath} in this import` } }] } : src;
    });
    return clone({ ...RAW.plan, sources, budget: { core: 71, rules: 0, available: 129, global: 60, machine: 30, fits: true }, applied: importState.applied, tag: importState.tag });
  },
  async importRehearse(edits) {
    await wait(2200);
    const t = RAW.plan.totals;
    const nSkip = Object.values(edits?.items || {}).filter((e) => e.action === 'skip-same').length;
    const copy = t.copy - nSkip;
    return {
      ok: true, ms: 15580, at: new Date().toISOString(), totals: t,
      accounting: { ok: true, planned: t.memories, copyPlanned: copy, skipPlanned: t.memories - copy, vaultMemoryFiles: copy, byScope: { global: t.global, machine: t.machine, project: copy - t.global - t.machine } },
      restore: { ok: true, via: 'rollbackImport', reverted: t.sources, remainingDiff: '', legacyChanged: [] },
      selfTest: { ok: true, ms: 5900, checks: [['甲方設定檔綁定', 'Settings-file binding (client A)'], ['乙方設定檔綁定', 'Settings-file binding (client B)'], ['共用資料夾不換成 junction', 'Shared folder is not turned into a junction'], ['git 專案 junction', 'Junction for the git project'], ['一鍵還原完成', 'One-click restore completed'], ['換回實體資料夾', 'Turned back into a real folder'], ['匯入後的修改保留', 'Changes made after import are kept'], ['新記憶放回', 'New memories are put back'], ['settings.json 一致', 'settings.json matches'], ['甲方資料夾一致', 'Client A folder matches'], ['乙方資料夾一致', 'Client B folder matches'], ['git 專案資料夾一致', 'Git project folder matches']].map(([name, nameEn]) => ({ name, ok: true, detail: '', en: { name: nameEn } })) },
      realUntouched: { ok: true, changed: 0 },
      health: [{ code: 'H07', severity: 'medium', title: '可能重複：同主題 3 筆', refs: 3 }, { code: 'H10', severity: 'medium', title: '檔案比較大', refs: 1 }],
      steps: [],
    };
  },
  async importApply() {
    await wait(1400);
    importState = { applied: true, tag: 'engram-import-20261022-0941' };
    const t = RAW.plan.totals;
    // ?import=deferred：模擬一個來源在規劃後被修改（SW-2）、一個來源正有對話在使用
    const live = RAW.plan.sources.filter((s) => s.resolvedPath && !s.target.archived).map((s) => s.resolvedPath);
    const deferred = VARIANT.import === 'deferred' ? [{ path: live[0], reason: 'changed-since-plan' }, { path: live[1], reason: 'active-session' }].filter((d) => d.path) : [];
    return { ok: true, tag: importState.tag, restorePoint: importState.tag, copied: t.copy, skipped: t.skip, bound: projects.filter((p) => !p.archived).length - deferred.length, archived: projects.filter((p) => p.archived).length, backupOnly: t.skip, deferred };
  },
  async guidelines() {
    await wait(120);
    return {
      adopted: guidelinesAdopted,
      current: '# CLAUDE.md\n\n## 1. Think Before Coding\n- State your assumptions explicitly.\n\n## 2. Simplicity First\n- Minimum code that solves the problem.\n',
      proposed: EN_DATA ? '# Working guidelines (moved from ~/.claude/CLAUDE.md, shared by both computers)\n\n## 1. Think Before Coding\n- State your assumptions explicitly.\n\n## 2. Simplicity First\n- Minimum code that solves the problem.\n' : '# 工作準則（由 ~/.claude/CLAUDE.md 搬入，兩台電腦共用）\n\n## 1. Think Before Coding\n- State your assumptions explicitly.\n\n## 2. Simplicity First\n- Minimum code that solves the problem.\n',
      coreLine: '@rules/user-guidelines.md', lines: 63,
    };
  },
  async adoptGuidelines() { await wait(400); guidelinesAdopted = true; return action('同步工作準則', ['core/rules/user-guidelines.md'], () => { guidelinesAdopted = false; }); },
  async revertGuidelines() { await wait(300); guidelinesAdopted = false; return { ok: true }; },
  async settings() { await wait(80); return clone(settings); },
  async saveSettings(patch) {
    await wait(150);
    V2.checkSettings(patch);
    const was = settings.autopilot;
    Object.assign(settings, patch);
    if (patch.machineLabel) self.label = patch.machineLabel;
    if (patch.autopilot === 'on' && was !== 'on') startDemoRun('enable');
    if (patch.autopilot === 'off') stopDemoRun();
    if (patch.autopilot !== undefined || patch.autopilotBudget !== undefined) { emit('autopilot', { id: apRunning?.id ?? null, status: apRunning ? 'running' : 'idle', summary: null }); emit('job', { id: 'curate' }); }
    emit('status', null);
    return clone(settings);
  },
  async importUndo() { await wait(600); importState = { applied: false, tag: null }; return { ok: true }; },
  // 記憶整理：與 app/src/tidy 的規則相同（決定只能在待決定或已產生指令時修改；依備註調整一定要有備註）
  async tidyList() {
    await wait(70);
    return tidyRecords.map((r) => ({ id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, appliedAt: r.appliedAt ?? null, scope: r.scope, request: r.request, summary: r.summary, status: r.status, counts: tidyCounts(r), ...(r.kind ? { kind: r.kind, dream: r.dream, autopilot: r.autopilot } : {}) }));
  },
  async tidyRecord(id) {
    await wait(90);
    const r = tidyById(id);
    return clone({ ...r, counts: tidyCounts(r), command: ['ready', 'applying', 'finishing'].includes(r.status) ? `/engram:tidy-apply ${r.id}` : null });
  },
  async tidyDecide(id, changes) {
    await wait(120);
    const r = tidyById(id);
    if (!['pending', 'ready'].includes(r.status)) throw Object.assign(new Error('這份整理記錄已經執行過，不能再修改決定'), { code: 'E_INVALID', en: { message: 'This tidy-up record has already been carried out, so its decisions can no longer change' } });
    for (const [itemId, ch] of Object.entries(changes || {})) {
      const it = r.items.find((x) => x.id === itemId);
      if (!it) continue;
      if (ch.decision !== undefined) it.decision = ch.decision;
      if (ch.note !== undefined) it.note = ch.note;
    }
    r.updatedAt = new Date().toISOString();
    emit('tidy', null);
    return { ok: true };
  },
  async tidyReady(id) {
    await wait(150);
    const r = tidyById(id);
    const missing = r.items.filter((it) => it.decision === 'custom' && !String(it.note || '').trim());
    if (missing.length) throw Object.assign(new Error(`「依備註調整」的項目要寫備註：${missing.map((it) => it.name).join('、')}`), { code: 'E_INVALID', en: { message: `Items set to "Adjust per note" need a note: ${missing.map((it) => it.name).join(', ')}` } });
    for (const it of r.items) if (!it.decision) it.decision = 'keep';
    r.status = 'ready';
    emit('tidy', null);
    emit('status', null);
    return { ok: true, command: `/engram:tidy-apply ${r.id}`, counts: tidyCounts(r) };
  },
  async tidyUndo(id, itemId) {
    await wait(300);
    const it = tidyById(id).items.find((x) => x.id === itemId);
    it.result = { ...it.result, status: 'undone', undoneAt: new Date().toISOString() };
    // 自動駕駛的記錄：同步標到執行紀錄、記成回饋（與 app/src/autopilot/run.mjs 的 noteTidyUndo 相同）
    for (const run of apRuns) for (const a of run.actions) if (a.kind === 'tidy' && a.record === id && a.item === itemId && !a.undone) markUndone(a);
    emit('tidy', null);
    return { ok: true, reverted: [sha()] };
  },
  async tidyDelete(id) {
    await wait(100);
    tidyRecords = tidyRecords.filter((r) => r.id !== id);
    emit('tidy', null);
    emit('status', null);
    return { ok: true };
  },
  // 1.4.0：讀取統計（依 ref 算出固定的合成數字）、[[連結]]、對話回顧狀態、待你確認、核心準則建議
  async memoryUsage(ref) {
    await wait(60);
    const h = [...ref].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
    const reads = h % 5 === 0 ? 0 : h % 13;
    const pid = projects[h % projects.length]?.pid;
    const day = (d) => new Date(NOW - d * 864e5).toISOString().slice(0, 10);
    // 2.0.0：情境召回帶出、帶出後被打開、搜尋列出、護欄命中（與 app/src/core/index.mjs 的 exposureOf 相同的欄位）
    const recalled = h % 4 === 0 ? 0 : h % 7;
    const recallOpened = Math.min(recalled, h % 3);
    return {
      tracking: true, since: day(84), reads, last: reads ? day(h % 9) : null, projects: reads && pid ? { [pid]: reads } : {}, byMachine: reads ? { [self.id]: reads } : {}, daily: [],
      recalled, recallOpened, openRate: recalled ? Math.round((recallOpened / recalled) * 1000) / 1000 : null, searched: h % 5, guarded: 0,
    };
  },
  async memoryLinks(ref) {
    await wait(50);
    const me = byRef(ref);
    const names = (b) => [...String(b || '').matchAll(/\[\[([^\]|#\n]+)/g)].map((x) => x[1].trim());
    const find = (n) => memories.find((m) => m.name === n || m.ref.split('/').pop() === `${n}.md`);
    return {
      out: me ? [...new Set(names(me.body))].map((n) => ({ name: n, ref: find(n)?.ref ?? null })) : [],
      in: memories.filter((m) => m.ref !== ref && me && names(m.body).includes(me.name)).map((m) => ({ ref: m.ref, name: m.name })),
    };
  },
  async dreamStatus(pid) {
    await wait(60);
    const i = projects.findIndex((x) => x.pid === pid);
    if (i < 0 || i > 2) return { pid, lastRunAt: null, pending: 0, oldestPendingAt: null, expiresInDays: null, retention: 30, sessions: 0 };
    return { pid, lastRunAt: i === 0 ? new Date(NOW - 9 * 864e5).toISOString() : null, pending: [4, 7, 2][i], oldestPendingAt: new Date(NOW - [25, 18, 6][i] * 864e5).toISOString(), expiresInDays: [5, 12, 24][i], retention: 30, sessions: [11, 7, 2][i] };
  },
  async reviewList() { await wait(80); return clone(reviewItems); },
  async reviewConfirm(items) {
    await wait(120);
    const refs = new Set(items.map((x) => x.ref));
    reviewItems = reviewItems.filter((x) => !refs.has(x.ref));
    const f = findings.find((x) => x.code === 'H23');
    if (f && !reviewItems.length) dropFinding(f.id);
    V2.markConfirmed([...refs]);
    emit('finding', null);
    return { ok: true, confirmed: [...refs], stale: [] };
  },
  async reviewRevert(ref) {
    await wait(150);
    reviewItems = reviewItems.filter((x) => x.ref !== ref);
    const f = findings.find((x) => x.code === 'H23');
    if (f && !reviewItems.length) dropFinding(f.id);
    return action(`退回 ${ref}`, [ref]);
  },
  async coreSuggestions() { await wait(60); return clone(coreSuggestions); },
  async applyCoreSuggestions(ids) {
    await wait(140);
    const add = coreSuggestions.filter((x) => ids.includes(x.id));
    coreSuggestions = coreSuggestions.filter((x) => !ids.includes(x.id));
    coreText = `${coreText.replace(/\n*$/, '')}\n\n${add.map((x) => x.text).join('\n')}\n`;
    return action('加入核心準則建議', ['core/CORE.md']);
  },
  // 1.5.0：自動駕駛（執行紀錄、立即執行、逐項或整輪復原）
  async autopilot() {
    await wait(80);
    const on = settings.autopilot === 'on';
    const monthly = settings.autopilotBudget;
    // 1.6.0：多台平等，列出開啟自動駕駛的電腦（展示版：另一台一直開著，這台依開關）
    const machines = AP_VARIANT === 'empty' ? [] : [{ mid: other.id, label: other.label, self: false, enabledAt: minutesAgo(60 * 24 * 3), lastRunAt: minutesAgo(60 * 5) }, ...(on ? [{ mid: self.id, label: self.label, self: true, enabledAt: minutesAgo(60 * 24), lastRunAt: apRuns[0]?.endedAt ?? null }] : [])];
    return {
      enabled: on, budget: { monthly, used: apUsed, remaining: Math.max(0, Math.round((monthly - apUsed) * 10000) / 10000) },
      machines,
      paused: apPaused(), feedback: clone(apFeedback.slice(-20)), running: apRunning ? clone(apRunning) : null,
      limit: AP_LIMIT && Date.parse(AP_LIMIT.resetAt) > Date.now() ? clone(AP_LIMIT) : null,
      runs: apRuns.map(apEntry),
    };
  },
  async autopilotRun(id) {
    await wait(90);
    return clone(apById(id));
  },
  async autopilotResume(category) {
    await wait(80);
    apFeedback.push({ at: new Date().toISOString(), category, resume: true, title: '', reason: '', mid: self.id });
    return this.autopilot();
  },
  async autopilotStart() {
    await wait(120);
    if (settings.autopilot !== 'on') throw Object.assign(new Error('自動駕駛目前是關閉的'), { code: 'E_INVALID', en: { message: 'Autopilot is turned off' } });
    startDemoRun('manual');
    return { started: true };
  },
  async autopilotUndo(id, index) {
    await wait(300);
    const run = apById(id);
    const one = index !== undefined && index !== null;
    const targets = one ? [Number(index)] : run.actions.map((_, i) => i).reverse();
    const results = [];
    for (const i of targets) {
      const a = run.actions[i];
      if (!a || a.status !== 'done' || a.undone || !(a.undo?.length || a.kind === 'tidy')) { if (one) results.push({ index: i, ok: false, message: EN_DATA ? 'This item has no change to undo' : '這一項沒有可以復原的變更' }); continue; }
      markUndone(a);
      results.push({ index: i, ok: true });
    }
    emit('autopilot', { id, status: run.status, summary: run.summary });
    return { ok: results.every((x) => x.ok), results };
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

// ── 自動駕駛的展示狀態與模擬 ──────────────────────────
let apRuns = AP_VARIANT === 'empty' ? [] : AP.runs;
let apFeedback = AP_VARIANT === 'empty' ? [] : AP.feedback;
let apUsed = AP_VARIANT === 'empty' ? 0 : 4.31;
let apRunning = null;
let apSeq = 0;
const apEntry = (r) => ({ id: r.id, reason: r.reason, startedAt: r.startedAt, endedAt: r.endedAt ?? null, status: r.status, summary: r.summary ?? null });
const apById = (id) => {
  const r = apRuns.find((x) => x.id === id);
  if (!r) throw Object.assign(new Error('找不到這次的執行紀錄'), { code: 'E_NOT_FOUND', en: { message: 'This run was not found' } });
  return r;
};
// 60 天內被復原 2 次以上的類別（與 app/src/autopilot/state.mjs 的 pausedCategories 相同）
function apPaused() {
  const resumed = new Map();
  for (const f of apFeedback) if (f.resume) resumed.set(f.category, Math.max(resumed.get(f.category) ?? 0, Date.parse(f.at)));
  const n = new Map();
  for (const f of apFeedback) if (!f.resume && Date.now() - Date.parse(f.at) <= 60 * 864e5 && Date.parse(f.at) > (resumed.get(f.category) ?? 0)) n.set(f.category, (n.get(f.category) ?? 0) + 1);
  return [...n].filter(([, c]) => c >= 2).map(([k]) => k).sort();
}
function markUndone(a) {
  a.undone = new Date().toISOString();
  apFeedback.push({ at: a.undone, category: a.category ?? a.kind, ref: a.refs?.[0] ?? null, title: a.title, reason: a.reason, mid: self.id });
  if (a.kind === 'tidy') {
    const it = tidyRecords.find((r) => r.id === a.record)?.items.find((x) => x.id === a.item);
    if (it?.result) it.result = { ...it.result, status: 'undone', undoneAt: a.undone };
    emit('tidy', null);
  }
}
/** 模擬一輪：開始後分兩段加入結果，最後收尾（展示版不會真的改任何東西） */
function startDemoRun(reason) {
  if (apRunning) return;
  const monthly = settings.autopilotBudget;
  const run = { v: 1, id: `ap-demo-${apSeq++}`, reason, machine: self.id, startedAt: new Date().toISOString(), endedAt: null, status: 'running', budget: { monthly, used: apUsed, remaining: Math.max(0, monthly - apUsed), run: Math.max(0, monthly - apUsed) }, actions: [], rejected: [], skipped: [], notes: [], calls: [], records: [], summary: null };
  apRuns.unshift(run);
  apRunning = run;
  const live = AP.live();
  const tick = (ms, fn) => setTimeout(() => { if (apRunning === run) { fn(); emit('autopilot', { id: run.id, status: run.status, summary: summarizeRun(run) }); emit('job', { id: 'curate' }); } }, ms);
  emit('autopilot', { id: run.id, status: 'running', summary: null });
  emit('job', { id: 'curate' });
  live.stages.forEach((acts, i) => tick(1400 * (i + 1), () => run.actions.push(...clone(acts))));
  tick(1400 * (live.stages.length + 1), () => {
    run.calls = live.calls;
    run.endedAt = new Date().toISOString();
    run.status = 'done';
    run.summary = summarizeRun(run);
    apUsed += run.summary.costUsd;
    apRunning = null;
  });
}
function stopDemoRun() {
  if (!apRunning) return;
  apRunning.status = 'interrupted';
  apRunning.endedAt = new Date().toISOString();
  apRunning = null;
}

// 待你確認（H23）的展示資料：一筆 Claude 修改的全域記憶、一筆新增的
let reviewItems = EN_DATA ? [
  { ref: 'global/lint-before-commit.md', kind: 'changed', sha: 'demo1', name: 'lint-before-commit', description: 'Run lint and unit tests before committing', previous: '---\nname: lint-before-commit\n---\n\nRun npm run lint and npm test before every commit.\n', current: '---\nname: lint-before-commit\n---\n\nRun npm run lint and npm test before every commit.\nSince 2026-11-05, also run npm run typecheck (type errors now fail the build).\n', previousMissing: false, changedAt: new Date(NOW - 26 * 3600e3).toISOString(), machine: 'office-7k2q' },
  { ref: 'global/meeting-notes-format.md', kind: 'new', sha: 'demo2', name: 'meeting-notes-format', description: 'Meeting notes: decisions first, then action items', previous: null, current: '---\nname: meeting-notes-format\ndescription: Meeting notes: decisions first, then action items\nmetadata:\n  type: feedback\n---\n\nPut decisions at the top, then action items with owners and dates.\n', previousMissing: false, changedAt: new Date(NOW - 3 * 3600e3).toISOString(), machine: 'home-3f9a' },
] : [
  { ref: 'global/lint-before-commit.md', kind: 'changed', sha: 'demo1', name: 'lint-before-commit', description: '提交前先跑 lint 與單元測試', previous: '---\nname: lint-before-commit\n---\n\n每次 commit 前先跑 npm run lint 與 npm test。\n', current: '---\nname: lint-before-commit\n---\n\n每次 commit 前先跑 npm run lint 與 npm test。\n2026-11-05 起也要跑 npm run typecheck（型別錯誤現在會讓建置失敗）。\n', previousMissing: false, changedAt: new Date(NOW - 26 * 3600e3).toISOString(), machine: 'office-7k2q' },
  { ref: 'global/meeting-notes-format.md', kind: 'new', sha: 'demo2', name: 'meeting-notes-format', description: '會議紀錄：決議在前、待辦在後', previous: null, current: '---\nname: meeting-notes-format\ndescription: 會議紀錄：決議在前、待辦在後\nmetadata:\n  type: feedback\n---\n\n會議紀錄先寫決議，再列待辦（負責人、期限）。\n', previousMissing: false, changedAt: new Date(NOW - 3 * 3600e3).toISOString(), machine: 'home-3f9a' },
];
// 核心準則建議（H24）：展示版預設沒有（?core=old 可以看到）
let coreSuggestions = VARIANT.core === 'old' ? [
  { id: 'memory-purpose', title: '說明記憶是為了什麼', reason: 'Anthropic 的記憶研究發現：告訴 Claude 記憶的用途、讓它自己判斷值得記什麼，比規定死規則效果好。', text: '記憶是寫給之後的對話用的：記下之後用得到、而且不寫下來就會遺失的事。', en: { title: 'Explain what memory is for', reason: "Anthropic's memory research found that telling Claude what memory is for works better than fixed rules." } },
] : [];

function CORE_TEXT() {
  return `# 核心準則

> 由 Engram 管理，兩台電腦共用。修改請在 Engram 介面進行。

## 溝通
- 一律用正體中文溝通；技術名詞與程式識別字保留原文。
- 主要環境：Windows 11、Git Bash。

## 工作方式
1. **先想清楚再動手**：說出假設；有多種解讀時列出來，不要默默選一個。
2. **簡單優先**：只寫解決問題所需的最少程式碼，不加沒被要求的功能。
3. **精準修改**：只改必須改的地方，維持既有風格。
4. **目標導向**：把任務轉成可驗證的成功條件，驗證通過才算完成。

## 記憶寫入協定
- 一件事一個檔案，寫之前先用 \`engram search\` 確認沒有重複。
- 日期一律寫絕對日期（2026-10-22），不寫「昨天」「上週」。
- 範圍判斷：
  - 只跟這個專案有關 → 照官方自動記憶寫入（專案範圍）
  - 每個專案都適用的偏好與經驗 → \`engram remember --scope global\`
  - 只跟這台電腦有關（路徑、安裝、網路、硬碟）→ \`engram remember --scope machine\`
- 不記錄金鑰或密碼的值，只記「存放在哪裡」。

## 記憶索引
@../global/INDEX.md
`;
}

function CORE_TEXT_EN() {
  return `# Core rules

> Managed by Engram and shared by both computers. Edit it in the Engram dashboard.

## Communication
- Lead with the answer; keep replies short.
- Main environment: Windows 11, Git Bash.

## How to work
1. **Think before coding**: state assumptions; when there are several readings, list them instead of picking one silently.
2. **Simplicity first**: write the minimum code that solves the problem; no features nobody asked for.
3. **Surgical changes**: touch only what you must and keep the existing style.
4. **Goal-driven**: turn tasks into verifiable success criteria; done means verified.

## Memory protocol
- One topic per file; run \`engram search\` first to avoid duplicates.
- Always write absolute dates (2026-10-22), never "yesterday" or "last week".
- Scope:
  - Only about this project → write it as a regular auto memory (project scope)
  - Preferences and lessons for every project → \`engram remember --scope global\`
  - Only about this computer (paths, installs, network, disks) → \`engram remember --scope machine\`
- Never record secret values; record where they are stored.

## Memory index
@../global/INDEX.md
`;
}

function fallbackData() {
  const self = { id: 'demo-pc-0001', label: '這台電腦', hostname: 'DEMO-PC' };
  const other = { id: 'demo-nb-0002', label: '另一台電腦', hostname: 'DEMO-NB' };
  const pid = 'sample-app-a1b2c';
  return {
    self, other,
    projects: [{ pid, name: '範例專案', aliases: [], remotes: ['github.com/example/sample-app'], paths: { [self.id]: { path: 'C:\\Work\\sample-app', exists: true, lastOpenedAt: new Date().toISOString(), method: 'junction' } }, counts: { memories: 1, findings: 0 }, lastActivityAt: new Date().toISOString(), archived: false, index: { lines: 3, bytes: 240 } }],
    memories: [
      { ref: 'global/sample-preference.md', scope: { kind: 'global' }, name: 'sample-preference', description: '範例：回覆一律使用正體中文', type: 'feedback', size: 420, updatedAt: new Date().toISOString(), pinned: false, tags: [], indexed: true, findings: [], body: '回覆一律使用正體中文。' },
      { ref: `projects/${pid}/memory/sample-decision.md`, scope: { kind: 'project', pid }, name: 'sample-decision', description: '範例：資料庫採用 SQLite', type: 'project', size: 520, updatedAt: new Date().toISOString(), pinned: false, tags: [], indexed: true, findings: [], body: '開發環境使用 SQLite，正式環境再評估。' },
    ],
    plan: { sources: [], totals: { sources: 0, memories: 0, copy: 0, skip: 0, global: 0, machine: 0, archived: 0, unknown: 0 } },
  };
}
