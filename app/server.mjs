// EnvKit 环境工具箱 — 本地 Web 服务（仅监听 127.0.0.1；静态页面 + JSON API）
// 所有 /api 请求需要启动时随机生成的 X-App-Token 头，防止本机其它网页跨站调用。
import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { DRY_RUN, buildChildEnv, checkTools, getDownloadSpec, getTool, installTool, listDownloadSpecs, listTools } from './tools.mjs';
import { analyzeProject } from './analyze.mjs';
import { THEME_IDS, loadThemeConfig, saveThemeConfig, validateThemeColors } from './theme-config.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, 'public');
const ROOT_DIR = resolve(HERE, '..');
const DEFAULT_DOWNLOAD_DIR = 'downloads';
const DEFAULT_DOWNLOAD_ABS = resolve(ROOT_DIR, DEFAULT_DOWNLOAD_DIR);
const DEFAULT_THEMES_CONFIG = process.env.ENVKIT_THEMES_CONFIG
  ? resolve(process.env.ENVKIT_THEMES_CONFIG)
  : join(ROOT_DIR, 'config', 'themes.json');
const MAX_BODY = 256 * 1024;
const MAX_JOB_LINES = 6000;
const DEFAULT_PORT = 5190;

function resolveDownloadDir(dirRel = DEFAULT_DOWNLOAD_DIR) {
  const rawDir = String(dirRel || DEFAULT_DOWNLOAD_DIR).trim() || DEFAULT_DOWNLOAD_DIR;
  if (/[\x00-\x1f]/.test(rawDir)) {
    return { ok: false, code: 'BAD_DIR', message: '下载目录路径包含非法字符' };
  }
  if (isAbsolute(rawDir)) {
    // 用户通过目录选择器或手动输入选择的绝对路径（任意磁盘/目录）
    return { ok: true, dir: resolve(rawDir) };
  }
  if (rawDir.includes('..') || /[<>:"|?*]/.test(rawDir)) {
    return { ok: false, code: 'BAD_DIR', message: '下载目录名不合法（请输入绝对路径，或工具目录内的相对目录名如 downloads）' };
  }
  const targetDir = resolve(ROOT_DIR, rawDir);
  if (!(targetDir === ROOT_DIR || targetDir.startsWith(ROOT_DIR + sep))) {
    return { ok: false, code: 'BAD_DIR', message: '相对下载目录必须位于工具目录内' };
  }
  return { ok: true, dir: targetDir };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolveBody({});
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (data === null || typeof data !== 'object' || Array.isArray(data)) return reject(new Error('请求体需为 JSON 对象'));
        resolveBody(data);
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function tokenOk(req, token) {
  const got = req.headers['x-app-token'];
  if (typeof got !== 'string' || got.length !== token.length) return false;
  try { return timingSafeEqual(Buffer.from(got), Buffer.from(token)); } catch { return false; }
}

function originOk(req, port) {
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

// ---------- job runner ----------
function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

function killTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { try { child.kill('SIGKILL'); } catch { /* ignore */ } });
    } else {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 1500).unref?.();
    }
  } catch { /* ignore */ }
}

export function createJobManager() {
  const jobs = new Map();
  let activeJobId = null;

  function appendLine(job, text, kind = 'out') {
    const chunks = stripAnsi(String(text)).split(/\r\n|\r|\n/);
    for (const raw of chunks) {
      const line = raw.replace(/\s+$/, '');
      if (!line) continue;
      job.lines.push({ i: job.lineSeq++, t: line, k: kind });
      if (job.lines.length > MAX_JOB_LINES) {
        job.lines.splice(0, job.lines.length - MAX_JOB_LINES);
      }
    }
  }

  function snapshot(job, since = 0) {
    if (!job) return null;
    const from = Number.isFinite(since) && since > 0 ? since : 0;
    const lines = job.lines.filter((l) => l.i >= from);
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      ids: job.ids,
      dir: job.dir || '',
      currentId: job.currentId,
      currentIndex: job.currentIndex,
      results: job.results,
      lines,
      totalLines: job.lines.length,
      cursor: job.lineSeq,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error || '',
    };
  }

  function runCommand(job, cmd, args, opts = {}) {
    return new Promise((resolveRun) => {
      if (job.cancelRequested) {
        resolveRun({ ok: false, code: null, timedOut: false, cancelled: true });
        return;
      }
      if (!opts.silent) appendLine(job, `$ ${cmd} ${args.join(' ')}`, 'cmd');
      let child;
      try {
        child = spawn(cmd, args, {
          env: buildChildEnv(opts.env || {}),
          cwd: opts.cwd,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        appendLine(job, `启动命令失败: ${err?.message || err}`, 'err');
        resolveRun({ ok: false, code: null, timedOut: false, cancelled: false, error: err?.message || String(err) });
        return;
      }
      job.currentChild = child;
      let timedOut = false;
      let cancelled = false;
      let settled = false;
      const timeoutMs = opts.timeoutMs || 600000;
      const timer = setTimeout(() => {
        timedOut = true;
        appendLine(job, `[超时] 命令执行超过 ${Math.round(timeoutMs / 1000)}s，已终止：${opts.label || cmd}`, 'err');
        killTree(child);
      }, timeoutMs);
      const outDec = new StringDecoder('utf8');
      const errDec = new StringDecoder('utf8');
      let outBuf = '';
      let errBuf = '';
      child.stdout.on('data', (d) => {
        const text = outBuf + outDec.write(d);
        const parts = text.split(/\r\n|\r|\n/);
        outBuf = parts.pop() || '';
        for (const part of parts) if (part.trim()) appendLine(job, part, 'out');
      });
      child.stderr.on('data', (d) => {
        const text = errBuf + errDec.write(d);
        const parts = text.split(/\r\n|\r|\n/);
        errBuf = parts.pop() || '';
        for (const part of parts) if (part.trim()) appendLine(job, part, 'err');
      });
      const finish = (code, error = '') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        job.currentChild = null;
        try {
          const tailOut = (outBuf + outDec.end()).trim();
          if (tailOut) for (const part of tailOut.split(/\r\n|\r|\n/)) if (part.trim()) appendLine(job, part, 'out');
          const tailErr = (errBuf + errDec.end()).trim();
          if (tailErr) for (const part of tailErr.split(/\r\n|\r|\n/)) if (part.trim()) appendLine(job, part, 'err');
        } catch { /* ignore */ }
        if (job.cancelRequested) cancelled = true;
        const ok = code === 0 && !timedOut && !cancelled && !error;
        if (!ok && !opts.silent) {
          if (cancelled) appendLine(job, '命令已取消', 'warn');
          else if (error) appendLine(job, `命令执行失败: ${error}`, 'err');
          else if (!timedOut) appendLine(job, `退出码: ${code ?? '?'}`, 'err');
        }
        resolveRun({ ok, code, timedOut, cancelled, error });
      };
      child.on('error', (err) => finish(null, err?.message || String(err)));
      child.on('close', (code) => finish(code));
    });
  }

  async function startInstall(ids) {
    if (activeJobId) {
      const active = jobs.get(activeJobId);
      if (active && active.status === 'running') return { ok: false, code: 'BUSY', message: '已有安装任务正在执行', job: snapshot(active, 0) };
    }
    const cleanIds = [...new Set((ids || []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (cleanIds.length === 0) return { ok: false, code: 'EMPTY', message: '没有勾选要安装的工具' };
    const unknown = cleanIds.filter((id) => !getTool(id));
    if (unknown.length) return { ok: false, code: 'UNKNOWN', message: `未知工具 id: ${unknown.join(', ')}` };

    const job = {
      id: randomUUID(),
      type: 'install',
      status: 'running',
      ids: cleanIds,
      currentId: null,
      currentIndex: 0,
      results: [],
      lines: [],
      lineSeq: 0,
      startedAt: Date.now(),
      finishedAt: null,
      cancelRequested: false,
      error: '',
      currentChild: null,
    };
    jobs.set(job.id, job);
    activeJobId = job.id;
    appendLine(job, `================ 开始安装 ${cleanIds.length} 个工具 (${new Date().toLocaleTimeString()}) ================`, 'sys');
    if (DRY_RUN) appendLine(job, '[dry-run] 当前为模拟安装模式（ENVKIT_DRY_RUN=1），不会执行真实安装命令', 'warn');

    const ctx = {
      log: (line) => appendLine(job, line, 'out'),
      run: (cmd, args, opts) => runCommand(job, cmd, args, opts),
      cache: job.cache || {},
    };

    // run async
    (async () => {
      let failed = 0;
      for (let i = 0; i < cleanIds.length; i++) {
        const id = cleanIds[i];
        const def = getTool(id);
        if (job.cancelRequested) break;
        job.currentId = id;
        job.currentIndex = i;
        appendLine(job, `---- (${i + 1}/${cleanIds.length}) 安装: ${def.name} (${id}) ----`, 'sys');
        let res;
        try {
          res = await installTool(id, ctx);
        } catch (err) {
          res = { ok: false, detail: `安装异常: ${err?.message || err}` };
        }
        if (job.cancelRequested || res?.cancelled) {
          job.results.push({ id, name: def.name, ok: false, cancelled: true, detail: '已取消' });
          appendLine(job, `---- 安装取消: ${def.name} (${id}) ----`, 'warn');
          break;
        }
        const ok = Boolean(res?.ok);
        if (!ok) failed++;
        const detail = res?.detail || (ok ? '安装成功' : '安装失败');
        job.results.push({ id, name: def.name, ok, detail });
        appendLine(job, `---- 安装${ok ? '成功' : '失败'}: ${def.name} (${id}) => ${detail} ----`, ok ? 'ok' : 'err');
      }
      if (job.cancelRequested) {
        job.status = 'cancelled';
        appendLine(job, '================ 安装任务已取消 ================', 'warn');
      } else {
        job.status = 'done';
        appendLine(job, `================ 安装任务结束 (${new Date().toLocaleTimeString()})：成功 ${job.results.filter((r) => r.ok).length}，失败 ${failed} ================`, failed ? 'warn' : 'ok');
      }
      job.finishedAt = Date.now();
      job.currentChild = null;
      if (activeJobId === job.id) activeJobId = null;
      // keep only latest 10 jobs
      while (jobs.size > 10) {
        const firstKey = jobs.keys().next().value;
        if (firstKey === activeJobId) break;
        jobs.delete(firstKey);
      }
    })();

    return { ok: true, job: snapshot(job, 0) };
  }

  async function startDownload(ids, dirRel = DEFAULT_DOWNLOAD_DIR) {
    if (activeJobId) {
      const active = jobs.get(activeJobId);
      if (active && active.status === 'running') return { ok: false, code: 'BUSY', message: '已有任务正在执行', job: snapshot(active, 0) };
    }
    const cleanIds = [...new Set((ids || []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (cleanIds.length === 0) return { ok: false, code: 'EMPTY', message: '没有勾选要下载安装包的工具' };
    const unknown = cleanIds.filter((id) => !getTool(id));
    if (unknown.length) return { ok: false, code: 'UNKNOWN', message: `未知工具 id: ${unknown.join(', ')}` };
    const unsupported = cleanIds.filter((id) => !getDownloadSpec(id));
    if (unsupported.length) {
      const names = unsupported.map((id) => getTool(id)?.name || id).join('、');
      return { ok: false, code: 'NO_SPEC', message: `以下工具没有可下载的离线安装包：${names}` };
    }
    const dirRes = resolveDownloadDir(dirRel);
    if (!dirRes.ok) return dirRes;
    const targetDir = dirRes.dir;

    const job = {
      id: randomUUID(), type: 'download', status: 'running', ids: cleanIds,
      dir: targetDir, currentId: null, currentIndex: 0, results: [], lines: [], lineSeq: 0,
      startedAt: Date.now(), finishedAt: null, cancelRequested: false, error: '', abortController: null,
    };
    jobs.set(job.id, job);
    activeJobId = job.id;
    appendLine(job, `================ 开始下载 ${cleanIds.length} 个安装包 (${new Date().toLocaleTimeString()}) ================`, 'sys');
    appendLine(job, `下载目录: ${targetDir}${DRY_RUN ? '（dry-run 模拟模式，不写入文件）' : ''}`, 'out');

    async function downloadOne(id) {
      const def = getTool(id);
      const spec = getDownloadSpec(id);
      const destLabel = join(targetDir, spec.file);
      if (DRY_RUN) {
        appendLine(job, `[dry-run] 模拟下载 ${def.name}: ${spec.url} -> ${destLabel}`, 'warn');
        await new Promise((r) => setTimeout(r, 80));
        return { ok: true, detail: `dry-run 模拟下载成功 (${spec.file})` };
      }
      mkdirSync(targetDir, { recursive: true });
      const target = join(targetDir, spec.file);
      if (existsSync(target)) {
        try {
          const st = statSync(target);
          if (st.isFile() && st.size > 0 && (!spec.size || st.size === spec.size)) {
            const mb = (st.size / 1048576).toFixed(2);
            appendLine(job, `安装包已存在，跳过下载: ${destLabel} (${mb} MB)`, 'ok');
            return { ok: true, detail: `文件已存在 ${spec.file} (${mb} MB)` };
          }
          unlinkSync(target);
        } catch { /* re-download */ }
      }
      const part = `${target}.part`;
      try { if (existsSync(part)) unlinkSync(part); } catch { /* ignore */ }
      appendLine(job, `开始下载: ${def.name} <- ${spec.url}`, 'cmd');
      appendLine(job, `保存到: ${destLabel}`, 'out');
      const ac = new AbortController();
      job.abortController = ac;
      let timedOut = false;
      const timeoutMs = 30 * 60 * 1000;
      const timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch { /* ignore */ } }, timeoutMs);
      let ws = null;
      try {
        const res = await fetch(spec.url, {
          redirect: 'follow', signal: ac.signal,
          headers: { 'User-Agent': 'envkit/0.3' },
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
        const contentEncoding = String(res.headers.get('content-encoding') || '').toLowerCase();
        const contentLength = Number(res.headers.get('content-length') || 0) || 0;
        // fetch() 会自动解压 gzip/br，此时 content-length 是压缩后大小，不能用来校验解压后的接收长度；
        // 有已知 spec.size 时以 spec.size 为准。
        const total = spec.size || (contentEncoding && contentEncoding !== 'identity' ? 0 : contentLength) || 0;
        const expectedSize = spec.size || total;
        ws = createWriteStream(part);
        const reader = res.body.getReader();
        let received = 0;
        let lastLog = Date.now();
        let lastPct = -1;
        while (true) {
          if (job.cancelRequested) { try { ac.abort(); } catch { /* ignore */ } break; }
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          await new Promise((resolveW, rejectW) => ws.write(buf, (err) => (err ? rejectW(err) : resolveW())));
          received += buf.length;
          if (Date.now() - lastLog >= 1200) {
            const pct = total ? Math.round((received * 100) / total) : 0;
            if (pct !== lastPct) {
              lastPct = pct;
              lastLog = Date.now();
              appendLine(job, `  下载进度: ${pct}% (${(received / 1048576).toFixed(1)} / ${total ? (total / 1048576).toFixed(1) : '?'} MB)`, 'out');
            }
          }
        }
        await new Promise((resolveW, rejectW) => ws.end((err) => (err ? rejectW(err) : resolveW())));
        ws = null;
        clearTimeout(timer);
        if (job.cancelRequested) {
          try { if (existsSync(part)) unlinkSync(part); } catch { /* ignore */ }
          return { ok: false, cancelled: true, detail: '已取消' };
        }
        if (timedOut) throw new Error('下载超时（30 分钟）');
        if (expectedSize && received !== expectedSize) throw new Error(`下载大小不一致: 期望 ${expectedSize} 字节，实际 ${received} 字节`);
        if (existsSync(target)) { try { unlinkSync(target); } catch { /* ignore */ } }
        renameSync(part, target);
        const mb = (received / 1048576).toFixed(2);
        appendLine(job, `下载完成: ${spec.file} (${mb} MB)`, 'ok');
        return { ok: true, detail: `已下载 ${spec.file} (${mb} MB)` };
      } catch (err) {
        clearTimeout(timer);
        try { if (ws) ws.destroy(); } catch { /* ignore */ }
        try { if (existsSync(part)) unlinkSync(part); } catch { /* ignore */ }
        if (job.cancelRequested) return { ok: false, cancelled: true, detail: '已取消' };
        const msg = timedOut ? '下载超时（30 分钟）' : `下载失败: ${err?.name === 'AbortError' ? '已中止' : (err?.message || err)}`;
        appendLine(job, msg, 'err');
        return { ok: false, detail: msg };
      } finally {
        job.abortController = null;
      }
    }

    (async () => {
      let failed = 0;
      for (let i = 0; i < cleanIds.length; i++) {
        const id = cleanIds[i];
        const def = getTool(id);
        if (job.cancelRequested) break;
        job.currentId = id;
        job.currentIndex = i;
        appendLine(job, `---- (${i + 1}/${cleanIds.length}) 下载: ${def.name} (${id}) ----`, 'sys');
        let res;
        try { res = await downloadOne(id); } catch (err) { res = { ok: false, detail: `下载异常: ${err?.message || err}` }; }
        if (job.cancelRequested || res?.cancelled) {
          job.results.push({ id, name: def.name, ok: false, cancelled: true, detail: '已取消' });
          appendLine(job, `---- 下载取消: ${def.name} (${id}) ----`, 'warn');
          break;
        }
        const ok = Boolean(res?.ok);
        if (!ok) failed++;
        const detail = res?.detail || (ok ? '下载成功' : '下载失败');
        job.results.push({ id, name: def.name, ok, detail });
        appendLine(job, `---- 下载${ok ? '成功' : '失败'}: ${def.name} (${id}) => ${detail} ----`, ok ? 'ok' : 'err');
      }
      if (job.cancelRequested) {
        job.status = 'cancelled';
        appendLine(job, '================ 下载任务已取消 ================', 'warn');
      } else {
        job.status = 'done';
        appendLine(job, `================ 下载任务结束 (${new Date().toLocaleTimeString()})：成功 ${job.results.filter((r) => r.ok).length}，失败 ${failed} ================`, failed ? 'warn' : 'ok');
      }
      job.finishedAt = Date.now();
      job.abortController = null;
      if (activeJobId === job.id) activeJobId = null;
      while (jobs.size > 10) {
        const firstKey = jobs.keys().next().value;
        if (firstKey === activeJobId) break;
        jobs.delete(firstKey);
      }
    })();

    return { ok: true, job: snapshot(job, 0) };
  }

  function getJob(id, since = 0) {
    let job = id ? jobs.get(id) : (activeJobId ? jobs.get(activeJobId) : [...jobs.values()].pop());
    if (!job) return { ok: true, job: null };
    return { ok: true, job: snapshot(job, since) };
  }

  function getActiveJob() {
    if (!activeJobId) return null;
    const job = jobs.get(activeJobId);
    if (!job || job.status !== 'running') return null;
    return snapshot(job, 0);
  }

  function cancelJob(id) {
    const job = id ? jobs.get(id) : (activeJobId ? jobs.get(activeJobId) : null);
    if (!job) return { ok: false, message: '没有可取消的任务' };
    if (job.status !== 'running') return { ok: true, job: snapshot(job, 0) };
    job.cancelRequested = true;
    appendLine(job, '收到取消请求，正在终止当前任务…', 'warn');
    if (job.abortController) { try { job.abortController.abort(); } catch { /* ignore */ } }
    if (job.currentChild) killTree(job.currentChild);
    return { ok: true, job: snapshot(job, 0) };
  }

  return { startInstall, startDownload, getJob, getActiveJob, cancelJob, snapshot };
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true, detached: true });
    } else if (process.platform === 'darwin') {
      execFile('open', [url], { detached: true });
    } else {
      execFile('xdg-open', [url], { detached: true });
    }
  } catch { /* ignore */ }
}

// 系统原生目录选择框（Windows）。非 Windows 返回不支持，由前端提示手动输入路径。
function pickFolder(mode = 'download') {
  return new Promise((resolvePick) => {
    if (process.platform !== 'win32') {
      resolvePick({ ok: false, message: '自动选择目录仅支持 Windows，请手动输入目录路径' });
      return;
    }
    const title = mode === 'project' ? '选择要分析的项目目录' : '选择安装包下载目录';
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$shell = New-Object -ComObject Shell.Application',
      `$folder = $shell.BrowseForFolder(0, '${title}', 65, 17)`,
      'if ($null -ne $folder) { Write-Output $folder.Self.Path }',
    ].join('; ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', script],
      { windowsHide: false, encoding: 'utf8', timeout: 5 * 60 * 1000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          if (err.killed) resolvePick({ ok: false, message: '等待选择目录超时，请重新选择或手动输入路径' });
          else resolvePick({ ok: false, message: '打开目录选择框失败，请手动输入路径' });
          return;
        }
        const p = String(stdout || '').trim();
        resolvePick(p ? { ok: true, path: p } : { ok: true, cancelled: true, path: '' });
      },
    );
  });
}

function parseArgs(argv) {
  const opts = { port: null, open: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--open') opts.open = true;
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
  }
  return opts;
}

export async function startServer({ port = null, token = null, quiet = false, configPath = DEFAULT_THEMES_CONFIG } = {}) {
  const themesConfigPath = resolve(configPath);
  const appToken = token || randomBytes(16).toString('hex');
  const jobManager = createJobManager();
  let actualPort = 0;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);

      if (pathname.startsWith('/api/')) {
        if (!originOk(req, actualPort)) return sendJson(res, 403, { ok: false, message: '非法来源' });
        if (!tokenOk(req, appToken)) return sendJson(res, 401, { ok: false, message: '缺少或无效的会话令牌' });
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: '仅支持 POST' });
        let body;
        try { body = await readJsonBody(req); } catch (err) { return sendJson(res, 400, { ok: false, message: err.message }); }
        return await handleApi(pathname, body, res);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Method Not Allowed');
      }

      if (pathname === '/' || pathname === '/index.html') {
        const html = readFileSync(join(PUBLIC_DIR, 'index.html'), 'utf8').replace('__APP_TOKEN__', appToken);
        res.writeHead(200, {
          'Content-Type': MIME['.html'],
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(html);
      }

      const rel = normalize(pathname).replace(/^([/\\])+/, '');
      const file = resolve(PUBLIC_DIR, rel);
      if (!file.startsWith(resolve(PUBLIC_DIR) + sep) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      res.writeHead(200, {
        'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      return createReadStream(file).pipe(res);
    } catch (err) {
      return sendJson(res, 500, { ok: false, message: `服务器内部错误: ${err?.message || err}` });
    }
  });

  async function handleApi(pathname, body, res) {
    switch (pathname) {
      case '/api/state': {
        const themeCfg = loadThemeConfig(themesConfigPath);
        return sendJson(res, 200, {
          ok: true,
          platform: process.platform,
          arch: process.arch,
          node: process.version,
          dryRun: DRY_RUN,
          tools: listTools(),
          downloadDir: DEFAULT_DOWNLOAD_DIR,
          defaultDownloadDir: DEFAULT_DOWNLOAD_ABS,
          downloadSpecs: listDownloadSpecs(),
          theme: themeCfg.theme,
          themes: themeCfg.themes,
          themeConfigPath: themesConfigPath,
          activeJob: jobManager.getActiveJob(),
        });
      }
      case '/api/settings/theme': {
        const theme = String(body.theme || '');
        if (!THEME_IDS.includes(theme)) return sendJson(res, 400, { ok: false, message: '不支持的主题配色' });
        const cfg = loadThemeConfig(themesConfigPath);
        cfg.theme = theme;
        const saved = saveThemeConfig(themesConfigPath, cfg);
        return sendJson(res, 200, { ok: true, theme: saved.theme, themes: saved.themes });
      }
      case '/api/settings/theme-colors': {
        const theme = String(body.theme || '');
        if (!THEME_IDS.includes(theme)) return sendJson(res, 400, { ok: false, message: '不支持的主题配色' });
        const checked = validateThemeColors(body.colors);
        if (!checked.ok) return sendJson(res, 400, { ok: false, message: checked.message });
        const cfg = loadThemeConfig(themesConfigPath);
        cfg.themes[theme] = { ...cfg.themes[theme], ...checked.colors };
        const saved = saveThemeConfig(themesConfigPath, cfg);
        return sendJson(res, 200, { ok: true, theme, colors: saved.themes[theme], themes: saved.themes });
      }
      case '/api/check': {
        const ids = Array.isArray(body.ids) && body.ids.length > 0 ? body.ids : listTools().map((t) => t.id);
        const requirements = body.requirements && typeof body.requirements === 'object' && !Array.isArray(body.requirements) ? body.requirements : {};
        const results = await checkTools(ids, requirements);
        const summary = {
          total: results.length,
          ok: results.filter((r) => r.level === 'OK').length,
          warn: results.filter((r) => r.level === 'WARN').length,
          fail: results.filter((r) => r.level === 'FAIL').length,
        };
        return sendJson(res, 200, { ok: true, results, summary });
      }
      case '/api/analyze': {
        const r = analyzeProject(body.path || '');
        if (!r.ok) {
          const status = r.code === 'NOT_FOUND' || r.code === 'NOT_DIR' ? 404 : 400;
          return sendJson(res, status, r);
        }
        return sendJson(res, 200, r);
      }
      case '/api/install': {
        const r = await jobManager.startInstall(Array.isArray(body.ids) ? body.ids : []);
        if (!r.ok) {
          const status = r.code === 'BUSY' ? 409 : 400;
          return sendJson(res, status, r);
        }
        return sendJson(res, 200, r);
      }
      case '/api/download': {
        const r = await jobManager.startDownload(Array.isArray(body.ids) ? body.ids : [], body.dir || DEFAULT_DOWNLOAD_ABS);
        if (!r.ok) {
          const status = r.code === 'BUSY' ? 409 : 400;
          return sendJson(res, status, r);
        }
        return sendJson(res, 200, r);
      }
      case '/api/download-files': {
        const dirRes = resolveDownloadDir(body.dir || DEFAULT_DOWNLOAD_ABS);
        if (!dirRes.ok) return sendJson(res, 400, dirRes);
        const files = {};
        for (const [id, spec] of Object.entries(listDownloadSpecs())) {
          const full = join(dirRes.dir, spec.file);
          let exists = false;
          let actualSize = 0;
          try {
            const st = statSync(full);
            exists = st.isFile() && st.size > 0;
            actualSize = st.isFile() ? st.size : 0;
          } catch { /* not exists */ }
          const sizeOk = exists && (!spec.size || actualSize === spec.size);
          files[id] = { exists: exists && sizeOk, actualSize, sizeOk, file: spec.file };
        }
        return sendJson(res, 200, { ok: true, dir: dirRes.dir, files });
      }
      case '/api/pick-folder': {
        const r = await pickFolder(body.mode === 'project' ? 'project' : 'download');
        return sendJson(res, 200, r);
      }
      case '/api/job': {
        const id = typeof body.id === 'string' ? body.id : '';
        const since = Number.isFinite(Number(body.since)) ? Number(body.since) : 0;
        return sendJson(res, 200, jobManager.getJob(id, since));
      }
      case '/api/job/cancel': {
        const r = jobManager.cancelJob(typeof body.id === 'string' ? body.id : '');
        return sendJson(res, 200, r);
      }
      default:
        return sendJson(res, 404, { ok: false, message: `未知接口: ${pathname}` });
    }
  }

  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;

  const basePort = Number.isFinite(port) && port !== null ? port : DEFAULT_PORT;
  const candidates = basePort === 0 ? [0] : Array.from({ length: 20 }, (_, i) => basePort + i);
  for (const p of candidates) {
    const bound = await new Promise((ok) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        ok({ ok: false, err });
      };
      const onListening = () => {
        server.removeListener('error', onError);
        ok({ ok: true });
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(p, '127.0.0.1');
    });
    if (bound.ok) {
      actualPort = server.address().port;
      break;
    }
    if (p === candidates[candidates.length - 1]) {
      throw new Error(`端口 ${basePort} 起连续 20 个端口都被占用：${bound.err?.message || ''}`);
    }
  }

  if (!quiet) {
    console.log('');
    console.log('  EnvKit 环境工具箱已启动（本地离线 Web 模式）');
    console.log(`  地址：http://127.0.0.1:${actualPort}`);
    console.log(`  平台：${process.platform}/${process.arch} · Node ${process.version}${DRY_RUN ? ' · dry-run' : ''}`);
    console.log('  关闭窗口或按 Ctrl+C 结束');
    console.log('');
  }

  return {
    port: actualPort,
    token: appToken,
    url: `http://127.0.0.1:${actualPort}`,
    server,
    close: () => new Promise((ok) => {
      server.close(() => ok());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    }),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  startServer({ port: opts.port })
    .then(({ url }) => { if (opts.open) openBrowser(url); })
    .catch((err) => {
      console.error('启动失败：' + (err?.message || err));
      process.exitCode = 1;
    });
}
