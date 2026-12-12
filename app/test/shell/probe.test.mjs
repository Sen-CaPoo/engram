// 相容性探測：不真的呼叫 claude，改用注入的假執行器；確認回傳格式、環境變數清理與暫存資料的清除。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CONTRACTS, CONTRACTS_REV } from '../../src/cli/probe/contracts.mjs';
import { childEnv, claudeArgs, createClaudeRunner, encodePath, probeOutput, runProbe } from '../../src/cli/probe/index.mjs';
import { mkTmp, rmTmp, useHomes } from './helpers.mjs';

let root;
before(() => {
  root = mkTmp();
  useHomes(root);
});
after(() => rmTmp(root));

describe('相容性探測', () => {
  test('C1–C7 七個契約', () => {
    assert.deepEqual(CONTRACTS.map((c) => c.id), ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']);
    for (const c of CONTRACTS) assert.match(c.label, /[一-鿿]/);
  });

  test('每個契約都有英文名稱（管理介面切到英文時顯示）', () => {
    for (const c of CONTRACTS) {
      assert.ok(c.en?.label, c.id);
      assert.doesNotMatch(c.en.label, /[一-鿿]/, c.id);
    }
  });

  test('清掉父 session 的環境變數，並讓探測用的 session 跳過 Engram hooks', () => {
    const env = childEnv({
      PATH: 'x', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_PID: '1',
      CLAUDE_CODE_MESSAGING_SOCKET: 'a', MESSAGING_TOKEN: 'b', CLAUDE_EFFORT: 'high', ANTHROPIC_API_KEY: 'keep',
    });
    assert.deepEqual(env, { PATH: 'x', ANTHROPIC_API_KEY: 'keep', ENGRAM_HEADLESS: '1' });
  });

  test('回傳 { at, claudeVersion, ok, checks[] }；暫存資料夾與編碼資料夾都清掉', async () => {
    const claudeHome = path.join(root, '.claude');
    const prompts = [];
    const runner = async (cwd, prompt, opts) => {
      prompts.push({ cwd, tools: !!opts?.tools });
      return 'NONE';
    };
    const before = new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('engram-probe-')));
    const r = await runProbe({ runner, claudeHome, version: async () => '2.1.306' });
    assert.deepEqual(Object.keys(r), ['at', 'claudeVersion', 'ok', 'checks', 'rev']);
    assert.equal(r.claudeVersion, '2.1.306');
    assert.equal(r.rev, CONTRACTS_REV);
    assert.equal(r.ok, false);
    for (const c of r.checks) {
      assert.deepEqual(Object.keys(c), ['id', 'label', 'ok', 'detail', 'en']);
      assert.deepEqual(Object.keys(c.en), ['label', 'detail']);
      assert.equal(c.en.label, CONTRACTS.find((x) => x.id === c.id).en.label);
      assert.doesNotMatch(c.en.detail, /[一-鿿]/, `${c.id} 的英文說明不能有中文`);
    }
    // 固定的中文說明有對應的英文；原始輸出原樣保留
    const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    assert.match(byId.C5.detail, /仍在頂層/);
    assert.equal(byId.C5.en.detail, 'Still at the top level (behavior changed, for reference only)');
    assert.match(byId.C2.en.detail, /^Expected .* · Actual NONE$/);
    assert.equal(byId.C1.en.detail, 'NONE');
    const ok = Object.fromEntries(r.checks.map((c) => [c.id, c.ok]));
    // 假執行器什麼都不做：只有不依賴 claude 回覆的 C5（欄位仍在頂層）與 C7（Node 判定 junction）通過
    assert.deepEqual(ok, { C1: false, C2: false, C3: false, C4: false, C5: true, C6: false, C7: true });
    assert.equal(prompts.length, 6);
    assert.ok(prompts.every((p) => p.cwd.startsWith(os.tmpdir()) || p.cwd.toLowerCase().startsWith(fs.realpathSync.native(os.tmpdir()).toLowerCase())));
    const leftover = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('engram-probe-') && !before.has(n));
    assert.deepEqual(leftover, []);
    const projects = path.join(claudeHome, 'projects');
    assert.deepEqual(fs.existsSync(projects) ? fs.readdirSync(projects) : [], [], 'C3 建立的 junction 與編碼資料夾要清掉');
  });

  test('only 只跑指定的契約', async () => {
    const r = await runProbe({ runner: async () => '', claudeHome: path.join(root, '.claude2'), only: ['C7'], version: async () => null });
    assert.deepEqual(r.checks.map((c) => c.id), ['C7']);
    assert.equal(r.ok, true);
  });

  // Claude Code 2.1.346 實測：SessionStart hook 改寫的 MEMORY.md 同一個對話就讀得到（2.1.341 以前讀到的是改寫前的內容）。
  // 正規化本來就不放在 SessionStart，兩種順序都相容；只有 hook 沒執行或看不出讀到哪一版才算失敗
  test('C4：hook 前後兩種讀取順序都算通過，細節寫出是哪一種', async () => {
    const claudeHome = path.join(root, '.claude-c4');
    const c4 = async (reply, { hook = true } = {}) => {
      const runner = async (cwd) => {
        // 模擬 SessionStart hook：把探測設定的 autoMemoryDirectory 裡的 MEMORY.md 改寫成新內容
        const mem = JSON.parse(fs.readFileSync(path.join(cwd, '.claude', 'settings.local.json'), 'utf8')).autoMemoryDirectory;
        if (hook) fs.writeFileSync(path.join(mem, 'MEMORY.md'), '- [new](new.md) — TOKEN-NEW-2222\n');
        return reply;
      };
      const [r] = (await runProbe({ runner, claudeHome, only: ['C4'], version: async () => null })).checks;
      assert.doesNotMatch(r.en.detail, /[一-鿿]/);
      return r;
    };
    const newer = await c4('TOKEN-NEW-2222\n');
    assert.equal(newer.ok, true);
    assert.match(newer.detail, /TOKEN-NEW：同一個對話就看得到/);
    const older = await c4('TOKEN-OLD-1111');
    assert.equal(older.ok, true);
    assert.match(older.detail, /TOKEN-OLD：同一個對話看不到/);
    const none = await c4('NONE');
    assert.equal(none.ok, false, '沒讀到索引');
    assert.match(none.detail, /沒有看到 MEMORY\.md 的內容/);
    // claude 沒有回答（逾時、API 錯誤）不能說成索引沒有載入
    for (const reply of ['', 'API Error: 529 Overloaded']) {
      const noReply = await c4(reply);
      assert.equal(noReply.ok, false);
      assert.doesNotMatch(noReply.detail, /索引沒有載入/);
      assert.match(noReply.detail, /沒有回報任何一版/);
    }
    assert.match((await c4('')).detail, /（沒有輸出）/);
    const both = await c4('TOKEN-OLD-1111 TOKEN-NEW-2222');
    assert.equal(both.ok, false, '兩版都說看到，無法判斷');
    assert.match(both.detail, /無法判斷/);
    const noHook = await c4('TOKEN-OLD-1111', { hook: false });
    assert.equal(noHook.ok, false, 'hook 沒執行');
    assert.match(noHook.detail, /hook 沒有執行/);
  });

  // 2.1.346 實測：--disallowedTools 含 Bash 時 claude 會在 stderr 印「Denying Bash also turns off the PowerShell tool…」；
  // 以前執行器把 stderr 併進回覆，探測細節的開頭都被這行佔掉
  const WARN = 'Denying Bash also turns off the PowerShell tool, so Claude has neither. To use PowerShell, set CLAUDE_CODE_USE_POWERSHELL_TOOL=1.\n';

  test('回覆以 stdout 為準；stdout 沒有內容時才用 stderr，並去掉已知的提醒（保留真正的錯誤）', () => {
    assert.equal(probeOutput('TOKEN-NEW-2222\n', WARN), 'TOKEN-NEW-2222\n');
    assert.equal(probeOutput('  \n', 'Error: not logged in\n'), 'Error: not logged in\n');
    assert.equal(probeOutput('', `${WARN}Error: not logged in\n`), 'Error: not logged in\n');
    assert.equal(probeOutput('', WARN.trimEnd()), '');
    // 多行、CRLF：只去掉提醒那一行
    assert.equal(probeOutput('', `Error: a\n${WARN}Error: b\n`), 'Error: a\nError: b\n');
    assert.equal(probeOutput('', `${WARN.replace('\n', '\r\n')}Error: c\r\n`), 'Error: c\r\n');
    assert.equal(probeOutput('', ''), '');
  });

  test('真正的執行器：用 claudeArgs 啟動 claude，回覆取自子程序的 stdout', async () => {
    const fake = path.join(root, 'fake-claude.mjs');
    fs.writeFileSync(fake, `process.stderr.write(${JSON.stringify(WARN)}); process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('TOKEN-NEW-2222\\n'));\n`);
    const calls = [];
    const spawnFn = (cmd, args, opts) => {
      calls.push({ cmd, args });
      return spawn(process.execPath, [fake], opts);
    };
    const out = await createClaudeRunner({ spawnFn })(root, 'prompt');
    assert.equal(out, 'TOKEN-NEW-2222\n');
    assert.equal(calls[0].cmd, 'claude');
    assert.deepEqual(calls[0].args, claudeArgs({}));
  });

  test('路徑編碼與 Claude Code 相同', () => {
    assert.equal(encodePath('C:\\Users\\you\\Desktop\\Demo_測試資料'), 'C--Users-you-Desktop-Demo-----');
  });
});
