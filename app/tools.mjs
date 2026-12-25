// EnvKit 环境工具箱 — 检查与安装逻辑（跨平台，Node.js 零依赖）
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { dirname, join, delimiter, isAbsolute } from 'node:path';

export const isWin = process.platform === 'win32';
export const isLinux = process.platform === 'linux';
export const DRY_RUN = process.env.ENVKIT_DRY_RUN === '1';

const CATEGORY_ORDER = ['构建必需', '运行必需', '构建工具', '推荐工具', '可选工具'];

function defsAll() {
  const common = [
    {
      id: 'go', name: 'Go 语言', req: '>= 1.26.3', category: '构建必需', required: true,
      desc: '编译 Go 服务端与单二进制程序', timeoutMs: 900000,
    },
    {
      id: 'node', name: 'Node.js + npm', req: '>= 20', category: '构建必需', required: true,
      desc: '构建内嵌前端静态资源 / 运行本工具', timeoutMs: 600000,
    },
    {
      id: 'postgres', name: 'PostgreSQL 16', req: '服务 + psql', category: '运行必需', required: true,
      desc: '本地关系型数据库服务（默认端口 5432）', timeoutMs: 900000,
    },
    { id: 'git', name: 'Git', req: '', category: '推荐工具', required: false, desc: '版本管理 / 技能脚本依赖', timeoutMs: 300000 },
    { id: 'python', name: 'Python 3', req: '', category: '推荐工具', required: false, desc: 'Agent / 技能脚本运行环境', timeoutMs: 300000 },
    { id: 'rg', name: 'ripgrep', req: 'rg', category: '推荐工具', required: false, desc: '代码与响应内容检索', timeoutMs: 240000 },
    { id: 'jq', name: 'jq', req: '', category: '推荐工具', required: false, desc: 'JSON 处理工具', timeoutMs: 240000 },
    { id: 'curl', name: 'curl', req: '', category: '推荐工具', required: false, desc: 'HTTP 请求工具', timeoutMs: 240000 },
  ];
  const linuxExtra = [
    { id: 'wget', name: 'wget', req: '', category: '推荐工具', required: false, desc: '文件下载工具', timeoutMs: 240000 },
    { id: 'rsync', name: 'rsync', req: '', category: '构建工具', required: false, desc: 'build.sh 同步前端静态产物', timeoutMs: 240000 },
    { id: 'nmap', name: 'nmap', req: '', category: '可选工具', required: false, desc: '端口 / 服务探测', timeoutMs: 180000 },
    { id: 'dig', name: 'dig (dnsutils)', req: '', category: '可选工具', required: false, desc: 'DNS 查询', timeoutMs: 240000 },
    { id: 'nc', name: 'nc (netcat)', req: '', category: '可选工具', required: false, desc: '网络调试', timeoutMs: 240000 },
    { id: 'whois', name: 'whois', req: '', category: '可选工具', required: false, desc: '域名 / 注册信息查询', timeoutMs: 240000 },
    { id: 'ping', name: 'ping (iputils)', req: '', category: '可选工具', required: false, desc: '连通性探测', timeoutMs: 240000 },
    {
      id: 'playwright', name: 'playwright-cli + Chromium', req: '', category: '可选工具', required: false,
      desc: '浏览器自动化技能（含 Chromium 下载）', timeoutMs: 1200000,
    },
    { id: 'docker', name: 'Docker + Compose', req: '', category: '可选工具', required: false, desc: '容器部署 / Docker 数据库', timeoutMs: 1500000 },
  ];
  // Linux 的构建工具（rsync）放在推荐之前，nmap 等可选在后
  const linux = [...common.slice(0, 8), ...linuxExtra.slice(0, 2), ...common.slice(8), ...linuxExtra.slice(2)];
  const winExtra = linuxExtra.filter((t) => ['nmap', 'playwright', 'docker'].includes(t.id));
  return isLinux ? linux : [...common, ...winExtra];
}

export function listTools() {
  return defsAll().map((t) => ({
    id: t.id, name: t.name, req: t.req, category: t.category,
    required: t.required, desc: t.desc,
  }));
}

// Windows 离线安装包直链（用于「下载安装包」到本地目录，便于离线/内网部署）
const WIN_DOWNLOADS = {
  go: {
    url: 'https://go.dev/dl/go1.27.5.windows-amd64.msi',
    file: 'go1.27.5.windows-amd64.msi', size: 66338816,
  },
  node: {
    url: 'https://nodejs.org/dist/v22.20.0/node-v22.20.0-x64.msi',
    file: 'node-v22.20.0-x64.msi', size: 31465472,
  },
  postgres: {
    url: 'https://get.enterprisedb.com/postgresql/postgresql-16.16-4-windows-x64.exe',
    file: 'postgresql-16.16-4-windows-x64.exe', size: 408830504,
  },
  git: {
    url: 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/Git-2.56.1-64-bit.exe',
    file: 'Git-2.56.1-64-bit.exe', size: 66870448,
  },
  python: {
    url: 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe',
    file: 'python-3.12.10-amd64.exe', size: 26964224,
  },
  rg: {
    url: 'https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-pc-windows-msvc.zip',
    file: 'ripgrep-16.0.0-x86_64-pc-windows-msvc.zip', size: 1782487,
  },
  jq: {
    url: 'https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-windows-amd64.exe',
    file: 'jq-windows-amd64.exe', size: 1035264,
  },
  nmap: {
    url: 'https://nmap.org/dist/nmap-7.80-setup.exe',
    file: 'nmap-7.80-setup.exe', size: 26922800,
  },
  docker: {
    url: 'https://desktop.docker.com/win/main/amd64/249122/Docker%20Desktop%20Installer.exe',
    file: 'Docker Desktop Installer.exe', size: 619714480,
  },
};

export function getDownloadSpec(id) {
  if (!isWin) return null;
  const s = WIN_DOWNLOADS[id];
  return s ? { ...s } : null;
}

export function listDownloadSpecs() {
  const out = {};
  for (const t of defsAll()) {
    const s = getDownloadSpec(t.id);
    if (s) out[t.id] = { file: s.file, url: s.url, size: s.size };
  }
  return out;
}

export function getTool(id) {
  return defsAll().find((t) => t.id === id) || null;
}

// ---------- PATH / executable resolution ----------
function extraBinDirs() {
  const dirs = [];
  if (isWin) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    dirs.push(
      join(pf, 'Go', 'bin'),
      join(pf, 'nodejs'),
      join(pf, 'PostgreSQL', '16', 'bin'),
      join(pf, 'PostgreSQL', '17', 'bin'),
      join(pf, 'PostgreSQL', '15', 'bin'),
      join(pf, 'Git', 'cmd'),
      join(pf86, 'Nmap'),
      join(pf, 'Nmap'),
      join(pf, 'Docker', 'Docker', 'resources', 'bin'),
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links') : '',
      process.env.APPDATA ? join(process.env.APPDATA, 'npm') : '',
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Python', 'Python312') : '',
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Python', 'Python311') : '',
    );
  } else {
    dirs.push('/usr/local/go/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/snap/bin');
    if (process.env.HOME) dirs.push(join(process.env.HOME, '.local', 'bin'));
  }
  const seen = new Set();
  return dirs.filter((d) => {
    if (!d) return false;
    const key = isWin ? d.toLowerCase() : d;
    if (seen.has(key)) return false;
    seen.add(key);
    try { return existsSync(d) && statSync(d).isDirectory(); } catch { return false; }
  });
}

export function buildChildEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  const base = process.env.PATH || process.env.Path || '';
  const merged = [...extraBinDirs(), base].filter(Boolean).join(delimiter);
  env.PATH = merged;
  if (isWin) env.Path = merged;
  env.NO_COLOR = '1';
  return env;
}

function splitPath(pathStr) {
  return String(pathStr || '').split(delimiter).map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
}

export function findExe(name, extraPaths = []) {
  const extensions = isWin && !/\.[a-z0-9]+$/i.test(name)
    ? ['', '.exe', '.cmd', '.bat', '.com']
    : [''];
  const candidates = [];
  if (isAbsolute(name) || name.includes('/') || name.includes('\\')) {
    for (const ext of extensions) candidates.push(name + ext);
  } else {
    const dirs = [...extraPaths, ...extraBinDirs(), ...splitPath(buildChildEnv().PATH)];
    for (const dir of dirs) {
      for (const ext of extensions) candidates.push(join(dir, name + ext));
    }
  }
  for (const c of candidates) {
    try {
      if (!existsSync(c) || !statSync(c).isFile()) continue;
      if (!isWin) accessSync(c, constants.X_OK);
      return c;
    } catch { /* keep trying */ }
  }
  return null;
}

export function runCapture(cmd, args = [], { timeoutMs = 15000, env = {}, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        env: buildChildEnv(env), cwd, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ ok: false, code: null, stdout: '', stderr: '', timedOut: false, error: err.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout.on('data', (d) => { if (stdout.length < 512 * 1024) stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { if (stderr.length < 512 * 1024) stderr += d.toString('utf8'); });
    child.on('error', (err) => finish({ ok: false, code: null, stdout, stderr, timedOut, error: err.message }));
    child.on('close', (code) => finish({ ok: code === 0 && !timedOut, code, stdout, stderr, timedOut, error: '' }));
  });
}

function firstLine(s) {
  return String(s || '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) || '';
}

function parseVersion(s) {
  const m = String(s || '').match(/(\d+(?:\.\d+){0,2})/);
  return m ? m[1].split('.').map((n) => Number(n)) : null;
}

function cmpVersion(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

async function portListening(port) {
  if (isWin) {
    const r = await runCapture(findExe('netstat', ['C:\\Windows\\System32\\netstat.exe']) || 'netstat.exe', ['-ano'], { timeoutMs: 5000 });
    return new RegExp(`[:.]${port}\\s+.*LISTENING`, 'i').test(r.stdout || '');
  }
  const pgIsReady = findExe('pg_isready');
  if (pgIsReady) {
    const r = await runCapture(pgIsReady, ['-h', '127.0.0.1', '-p', String(port)], { timeoutMs: 3000 });
    if (r.ok) return true;
  }
  const ss = findExe('ss');
  if (ss) {
    const r = await runCapture(ss, ['-ltn'], { timeoutMs: 3000 });
    if (new RegExp(`[:.]${port}\\s`).test(r.stdout || '')) return true;
  }
  const netstat = findExe('netstat');
  if (netstat) {
    const r = await runCapture(netstat, ['-ltn'], { timeoutMs: 3000 });
    if (new RegExp(`[:.]${port}\\s`).test(r.stdout || '')) return true;
  }
  return false;
}

function baseResult(def, ok, detail) {
  const level = ok ? 'OK' : (def.required ? 'FAIL' : 'WARN');
  return { id: def.id, name: def.name, ok, level, detail };
}

async function checkPsql(def) {
  const extra = isWin
    ? ['C:\\Program Files\\PostgreSQL\\16\\bin\\psql.exe', 'C:\\Program Files\\PostgreSQL\\17\\bin\\psql.exe', 'C:\\Program Files\\PostgreSQL\\15\\bin\\psql.exe']
    : [];
  const p = findExe(isWin ? 'psql.exe' : 'psql', extra);
  if (!p) return baseResult(def, false, '未安装（需要 PostgreSQL 16 服务与 psql）');
  const ver = await runCapture(p, ['--version'], { timeoutMs: 6000 });
  const listening = await portListening(5432);
  const verText = firstLine(ver.stdout || ver.stderr) || p;
  if (listening) return baseResult(def, true, `${verText}；127.0.0.1:5432 监听中 (${p})`);
  return baseResult(def, false, `${verText} 已安装，但 127.0.0.1:5432 未监听（服务未启动？）(${p})`);
}

function requirementOf(opts) {
  if (!opts) return '';
  if (typeof opts === 'string') return opts;
  return opts.minVersion || '';
}

export async function checkTool(id, opts = {}) {
  const def = getTool(id);
  if (!def) return { id, name: String(id), ok: false, level: 'FAIL', detail: '未知工具 id' };
  const minVersionOpt = requirementOf(opts);
  try {
    switch (id) {
      case 'go': {
        const p = findExe(isWin ? 'go.exe' : 'go', isWin ? ['C:\\Program Files\\Go\\bin\\go.exe'] : ['/usr/local/go/bin/go']);
        const requiredVer = minVersionOpt || '1.26.3';
        if (!p) return baseResult(def, false, `未安装（需要 Go >= ${requiredVer}）`);
        const r = await runCapture(p, ['version'], { timeoutMs: 6000 });
        const m = (r.stdout || '').match(/go(\d+\.\d+(?:\.\d+)?)/);
        if (!m) return baseResult(def, false, `无法解析 Go 版本: ${firstLine(r.stdout || r.stderr)}`);
        const ok = cmpVersion(parseVersion(m[1]), parseVersion(requiredVer)) >= 0;
        return baseResult(def, ok, ok ? `Go ${m[1]} (${p})` : `Go ${m[1]} 版本过低，需 >= ${requiredVer} (${p})`);
      }
      case 'node': {
        const p = findExe('node', isWin ? ['C:\\Program Files\\nodejs\\node.exe'] : []);
        const requiredVer = minVersionOpt || '20';
        if (!p) return baseResult(def, false, `未安装（需要 Node.js >= ${requiredVer} + npm）`);
        const v = await runCapture(p, ['-v'], { timeoutMs: 6000 });
        const ver = firstLine(v.stdout).replace(/^v/i, '');
        const parsed = parseVersion(ver);
        const nodeOk = parsed && cmpVersion(parsed, parseVersion(requiredVer)) >= 0;
        const npm = findExe(isWin ? 'npm.cmd' : 'npm', isWin ? ['C:\\Program Files\\nodejs\\npm.cmd'] : []);
        if (!nodeOk) return baseResult(def, false, `Node.js v${ver || '?'} 版本过低，需 >= ${requiredVer} (${p})`);
        if (!npm) return baseResult(def, false, `Node.js v${ver} 已有，但未找到 npm (${p})`);
        let npmVer = '';
        const npmCli = isWin ? join(dirname(p), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null;
        if (npmCli && existsSync(npmCli)) {
          const nv = await runCapture(p, [npmCli, '-v'], { timeoutMs: 12000 });
          npmVer = firstLine(nv.stdout || nv.stderr);
        } else {
          const nv = await runCapture(npm, ['-v'], { timeoutMs: 12000 });
          npmVer = firstLine(nv.stdout || nv.stderr);
        }
        return baseResult(def, true, `Node.js v${ver}, npm ${npmVer || '?'} (${p})`);
      }
      case 'postgres': return await checkPsql(def);
      case 'git': {
        const p = findExe('git', isWin ? ['C:\\Program Files\\Git\\cmd\\git.exe'] : []);
        if (!p) return baseResult(def, false, '未安装');
        const r = await runCapture(p, ['--version'], { timeoutMs: 6000 });
        return baseResult(def, Boolean(firstLine(r.stdout)), `${firstLine(r.stdout) || 'git'} (${p})`);
      }
      case 'python': {
        const names = isWin ? ['python', 'py'] : ['python3', 'python'];
        let p = null;
        for (const n of names) { p = findExe(n); if (p) break; }
        if (!p) return baseResult(def, false, `未安装 Python 3${minVersionOpt ? `（需要 >= ${minVersionOpt}）` : ''}`);
        const r = await runCapture(p, ['--version'], { timeoutMs: 8000 });
        const out = firstLine(`${r.stdout} ${r.stderr}`);
        if (!/Python/i.test(out)) return baseResult(def, false, `python 命令异常: ${out || p}`);
        if (minVersionOpt) {
          const pv = parseVersion(out);
          if (!pv || cmpVersion(pv, parseVersion(minVersionOpt)) < 0) {
            return baseResult(def, false, `${out} 版本过低，需 >= ${minVersionOpt} (${p})`);
          }
        }
        return baseResult(def, true, `${out} (${p})`);
      }
      case 'rg': {
        const p = findExe('rg'); if (!p) return baseResult(def, false, '未安装 ripgrep');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout) || 'rg'} (${p})`);
      }
      case 'jq': {
        const p = findExe('jq', [join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'jq.exe')]);
        if (!p) return baseResult(def, false, '未安装 jq');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout || r.stderr) || 'jq'} (${p})`);
      }
      case 'curl': {
        const p = findExe(isWin ? 'curl.exe' : 'curl', isWin ? ['C:\\Windows\\System32\\curl.exe'] : []);
        if (!p) return baseResult(def, false, '未找到 curl');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout) || 'curl'} (${p})`);
      }
      case 'wget': {
        const p = findExe('wget'); if (!p) return baseResult(def, false, '未安装 wget');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout) || 'wget'} (${p})`);
      }
      case 'nmap': {
        const p = findExe('nmap', isWin ? ['C:\\Program Files (x86)\\Nmap\\nmap.exe', 'C:\\Program Files\\Nmap\\nmap.exe'] : []);
        if (!p) return baseResult(def, false, '未安装 nmap');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout) || 'nmap'} (${p})`);
      }
      case 'dig': {
        const p = findExe('dig'); if (!p) return baseResult(def, false, '未安装 dnsutils / dig');
        const r = await runCapture(p, ['-v'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout || r.stderr) || 'dig'} (${p})`);
      }
      case 'nc': {
        const p = findExe('nc') || findExe('ncat');
        if (!p) return baseResult(def, false, '未安装 netcat');
        return baseResult(def, true, `netcat (${p})`);
      }
      case 'whois': {
        const p = findExe('whois'); if (!p) return baseResult(def, false, '未安装 whois');
        return baseResult(def, true, `whois (${p})`);
      }
      case 'ping': {
        const p = findExe(isWin ? 'ping.exe' : 'ping', isWin ? ['C:\\Windows\\System32\\ping.exe'] : []);
        if (!p) return baseResult(def, false, '未安装 ping');
        return baseResult(def, true, `ping (${p})`);
      }
      case 'rsync': {
        const p = findExe('rsync'); if (!p) return baseResult(def, false, '未安装 rsync');
        const r = await runCapture(p, ['--version'], { timeoutMs: 5000 });
        return baseResult(def, true, `${firstLine(r.stdout) || 'rsync'} (${p})`);
      }
      case 'playwright': {
        const p = findExe('playwright-cli', isWin ? [join(process.env.APPDATA || '', 'npm', 'playwright-cli.cmd')] : []);
        if (!p) return baseResult(def, false, '未安装 playwright-cli（需先安装 Node.js）');
        return baseResult(def, true, `playwright-cli 可用 (${p})`);
      }
      case 'docker': {
        const p = findExe('docker', isWin ? ['C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe'] : []);
        if (!p) return baseResult(def, false, '未安装 Docker（可选）');
        const r = await runCapture(p, ['--version'], { timeoutMs: 8000 });
        const c = await runCapture(p, ['compose', 'version'], { timeoutMs: 8000 });
        const compose = c.ok ? `；${firstLine(c.stdout)}` : '；未检测到 docker compose';
        return baseResult(def, true, `${firstLine(r.stdout || r.stderr) || 'docker'}${compose} (${p})`);
      }
      default:
        return baseResult(def, false, '未实现检查');
    }
  } catch (err) {
    return baseResult(def, false, `检查异常: ${err?.message || err}`);
  }
}

export async function checkTools(ids, requirements = {}) {
  const unique = [...new Set(ids || [])];
  return Promise.all(unique.map((id) => checkTool(id, requirements?.[id] || {})));
}

// ---------- install ----------
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function installWinget(ctx, pkg, extra = [], timeoutMs) {
  const wg = findExe('winget', [
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe') : '',
    'C:\\Windows\\System32\\winget.exe',
  ]);
  if (!wg) return { ok: false, detail: '未找到 winget，无法自动安装（请安装 Microsoft Store 的 App Installer）' };
  const args = ['install', '--id', pkg, '--exact', '--source', 'winget', '--silent',
    '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity', ...extra];
  return ctx.run(wg, args, { timeoutMs: timeoutMs || 900000, label: `winget install ${pkg}` });
}

async function detectPkgManager(ctx) {
  if (findExe('apt-get')) return 'apt';
  if (findExe('dnf')) return 'dnf';
  if (findExe('yum')) return 'yum';
  return null;
}

async function ensureSudo(ctx) {
  if (process.getuid && process.getuid() === 0) return { cmd: null, prefix: [] };
  const sudo = findExe('sudo');
  if (!sudo) return { error: '需要 root 权限或 sudo 才能安装软件' };
  const r = await ctx.run(sudo, ['-n', 'true'], { timeoutMs: 8000, label: '检查免密 sudo', silent: true });
  if (!r.ok) return { error: '当前为非 root 用户且无免密 sudo；请用 root 运行本工具，或配置免密 sudo 后重试' };
  return { cmd: sudo, prefix: ['-n'] };
}

function pkgCmd(pm) {
  if (pm === 'apt') return ['apt-get', ['-y']];
  if (pm === 'dnf') return ['dnf', ['-y']];
  return ['yum', ['-y']];
}

async function rootRun(ctx, sudoInfo, cmd, args, opts = {}) {
  if (sudoInfo.cmd) return ctx.run(sudoInfo.cmd, [...sudoInfo.prefix, cmd, ...args], opts);
  return ctx.run(cmd, args, opts);
}

async function aptEnsureUpdated(ctx, pm, sudoInfo) {
  if (pm !== 'apt') return;
  ctx.cache = ctx.cache || {};
  if (ctx.cache.aptUpdated) return;
  ctx.cache.aptUpdated = true;
  await rootRun(ctx, sudoInfo, 'apt-get', ['update', '-y'], { timeoutMs: 180000, label: 'apt-get update' });
}

async function pkgInstall(ctx, pm, sudoInfo, packages, opts = {}) {
  if (!pm) return { ok: false, detail: '未识别的包管理器，无法自动安装' };
  await aptEnsureUpdated(ctx, pm, sudoInfo);
  const [bin, baseArgs] = pkgCmd(pm);
  if (pm === 'apt') {
    return rootRun(ctx, sudoInfo, bin, [...baseArgs, 'install', '--no-install-recommends', ...packages], { timeoutMs: opts.timeoutMs || 600000, label: `安装 ${packages.join(' ')}` });
  }
  return rootRun(ctx, sudoInfo, bin, [...baseArgs, 'install', ...packages], { timeoutMs: opts.timeoutMs || 600000, label: `安装 ${packages.join(' ')}` });
}

async function installPlaywright(ctx, sudoInfo) {
  const npm = findExe(isWin ? 'npm.cmd' : 'npm', isWin ? ['C:\\Program Files\\nodejs\\npm.cmd'] : []);
  if (!npm) return { ok: false, detail: '未找到 npm，请先安装 Node.js（可勾选 node 安装）' };
  let r1;
  if (isWin) {
    const node = findExe('node', ['C:\\Program Files\\nodejs\\node.exe']);
    const npmCli = node ? join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null;
    if (!node || !npmCli || !existsSync(npmCli)) return { ok: false, detail: '未找到 Node.js/npm-cli.js，无法全局安装 playwright' };
    r1 = await ctx.run(node, [npmCli, 'install', '-g', '@playwright/mcp@latest', '@playwright/cli@latest', 'playwright@latest'], { timeoutMs: 600000, label: 'npm install -g playwright 相关包' });
  } else {
    r1 = await (sudoInfo?.cmd
      ? ctx.run(sudoInfo.cmd, [...sudoInfo.prefix, npm, 'install', '-g', '@playwright/mcp@latest', '@playwright/cli@latest', 'playwright@latest'], { timeoutMs: 600000, label: 'npm install -g playwright 相关包' })
      : ctx.run(npm, ['install', '-g', '@playwright/mcp@latest', '@playwright/cli@latest', 'playwright@latest'], { timeoutMs: 600000, label: 'npm install -g playwright 相关包' }));
  }
  if (!r1.ok) return { ok: false, detail: `npm 全局安装失败（退出码 ${r1.code ?? '?'}）` };
  let r2;
  if (isWin) {
    const node = findExe('node', ['C:\\Program Files\\nodejs\\node.exe']);
    const directCli = join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright', 'cli.js');
    const npxCli = node ? join(dirname(node), 'node_modules', 'npm', 'bin', 'npx-cli.js') : null;
    if (existsSync(directCli)) {
      r2 = await ctx.run(node, [directCli, 'install', 'chromium'], { timeoutMs: 900000, label: 'playwright install chromium' });
    } else if (node && npxCli && existsSync(npxCli)) {
      r2 = await ctx.run(node, [npxCli, 'playwright', 'install', 'chromium'], { timeoutMs: 900000, label: 'playwright install chromium' });
    } else {
      return { ok: false, detail: '未找到 playwright CLI，无法安装 Chromium' };
    }
  } else {
    const script = 'npx playwright install --with-deps chromium';
    r2 = sudoInfo?.cmd
      ? await ctx.run(sudoInfo.cmd, [...sudoInfo.prefix, 'bash', '-lc', script], { timeoutMs: 900000, label: 'playwright install --with-deps chromium' })
      : await ctx.run('bash', ['-lc', script], { timeoutMs: 900000, label: 'playwright install --with-deps chromium' });
  }
  if (!r2.ok) return { ok: false, detail: `Chromium 安装失败（退出码 ${r2.code ?? '?'}）` };
  return { ok: true, detail: 'playwright-cli + Chromium 安装完成' };
}

async function installLinux(ctx, def) {
  const sudoInfo = await ensureSudo(ctx);
  if (sudoInfo.error) return { ok: false, detail: sudoInfo.error };
  const pm = await detectPkgManager(ctx);
  const id = def.id;
  const pkgMap = {
    git: ['git'], python: ['python3', 'python3-pip'], rg: ['ripgrep'], jq: ['jq'], curl: ['curl'], wget: ['wget'],
    nmap: ['nmap'], rsync: ['rsync'], whois: ['whois'],
    dig: pm === 'apt' ? ['dnsutils'] : ['bind-utils'],
    nc: pm === 'apt' ? ['netcat-openbsd'] : ['nmap-ncat'],
    ping: pm === 'apt' ? ['iputils-ping'] : ['iputils'],
  };
  switch (id) {
    case 'go': {
      const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
      const url = `https://go.dev/dl/go1.27.5.linux-${arch}.tar.gz`;
      const tmp = '/tmp/envkit-go1.27.5.tar.gz';
      const dl = findExe('curl') || findExe('wget');
      if (!dl) return { ok: false, detail: '缺少 curl/wget，无法下载 Go' };
      const isCurl = /curl$/.test(dl);
      const r1 = await ctx.run(dl, isCurl ? ['-fSL', url, '-o', tmp] : ['-q', url, '-O', tmp], { timeoutMs: 600000, label: '下载 Go 1.27.5' });
      if (!r1.ok) return { ok: false, detail: '下载 Go 失败' };
      const script = `set -e; rm -rf /usr/local/go; tar -C /usr/local -xzf ${tmp}; echo 'export PATH=/usr/local/go/bin:$PATH' > /etc/profile.d/go.sh`;
      const r2 = await rootRun(ctx, sudoInfo, 'bash', ['-c', script], { timeoutMs: 180000, label: '解压安装 Go 到 /usr/local/go' });
      if (!r2.ok) return { ok: false, detail: '解压安装 Go 失败' };
      return { ok: true, detail: 'Go 1.27.5 安装完成（/usr/local/go，重开终端生效）' };
    }
    case 'node': {
      const script = pm === 'apt'
        ? 'curl -fsSL https://deb.nodesource.com/setup_20.x | bash -'
        : 'curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -';
      const r1 = await rootRun(ctx, sudoInfo, 'bash', ['-c', script], { timeoutMs: 300000, label: '添加 NodeSource 20.x 源' });
      if (!r1.ok) return { ok: false, detail: '添加 NodeSource 源失败' };
      const r2 = await pkgInstall(ctx, pm, sudoInfo, ['nodejs'], { timeoutMs: 600000 });
      return r2.ok ? { ok: true, detail: 'Node.js 20.x 安装完成' } : { ok: false, detail: 'Node.js 安装失败' };
    }
    case 'postgres': {
      if (pm === 'apt') {
        const r = await pkgInstall(ctx, pm, sudoInfo, ['postgresql', 'postgresql-contrib'], { timeoutMs: 600000 });
        if (!r.ok) return { ok: false, detail: 'PostgreSQL 安装失败' };
        await rootRun(ctx, sudoInfo, 'systemctl', ['enable', '--now', 'postgresql'], { timeoutMs: 30000 });
        return { ok: true, detail: 'PostgreSQL 安装完成；请按项目需要创建数据库用户与库' };
      }
      const r = await pkgInstall(ctx, pm, sudoInfo, ['postgresql-server', 'postgresql-contrib'], { timeoutMs: 600000 });
      if (!r.ok) return { ok: false, detail: 'PostgreSQL 安装失败' };
      await rootRun(ctx, sudoInfo, 'postgresql-setup', ['--initdb'], { timeoutMs: 60000 });
      await rootRun(ctx, sudoInfo, 'systemctl', ['enable', '--now', 'postgresql'], { timeoutMs: 30000 });
      return { ok: true, detail: 'PostgreSQL 安装完成；请按项目需要创建数据库用户与库' };
    }
    case 'docker': {
      const r = await rootRun(ctx, sudoInfo, 'bash', ['-c', 'curl -fsSL https://get.docker.com | sh'], { timeoutMs: 900000, label: '安装 Docker (get.docker.com)' });
      if (!r.ok) return { ok: false, detail: 'Docker 安装失败' };
      return { ok: true, detail: 'Docker 安装完成；非 root 使用请执行 sudo usermod -aG docker $USER 后重新登录' };
    }
    case 'playwright': return await installPlaywright(ctx, sudoInfo);
    default: {
      const pkgs = pkgMap[id];
      if (!pkgs) return { ok: false, detail: `不支持的安装 id: ${id}` };
      const r = await pkgInstall(ctx, pm, sudoInfo, pkgs, { timeoutMs: def.timeoutMs || 600000 });
      return r.ok ? { ok: true, detail: `${pkgs.join(' ')} 安装完成` } : { ok: false, detail: `安装 ${pkgs.join(' ')} 失败（退出码 ${r.code ?? '?'}）` };
    }
  }
}

async function installWindows(ctx, def) {
  const id = def.id;
  switch (id) {
    case 'go': { const r = await installWinget(ctx, 'GoLang.Go', [], 900000); return r.ok ? { ok: true, detail: 'Go 安装完成（重开终端生效）' } : { ok: false, detail: 'Go 安装失败' }; }
    case 'node': { const r = await installWinget(ctx, 'OpenJS.NodeJS.LTS', [], 600000); return r.ok ? { ok: true, detail: 'Node.js 安装完成' } : { ok: false, detail: 'Node.js 安装失败' }; }
    case 'postgres': {
      ctx.log('提示：无人值守安装将把 postgres 超级用户密码设为 EnvKitPg_2026、端口 5432；耗时可能数分钟。');
      const r = await installWinget(ctx, 'PostgreSQL.PostgreSQL.16', ['--override', '--mode unattended --unattendedmodeui none --superpassword EnvKitPg_2026 --serverport 5432'], 900000);
      return r.ok ? { ok: true, detail: 'PostgreSQL 16 安装完成（postgres 密码 EnvKitPg_2026，请及时修改）' } : { ok: false, detail: 'PostgreSQL 安装失败' };
    }
    case 'git': { const r = await installWinget(ctx, 'Git.Git', [], 300000); return r.ok ? { ok: true, detail: 'Git 安装完成' } : { ok: false, detail: 'Git 安装失败' }; }
    case 'python': { const r = await installWinget(ctx, 'Python.Python.3.12', [], 600000); return r.ok ? { ok: true, detail: 'Python 3.12 安装完成' } : { ok: false, detail: 'Python 安装失败' }; }
    case 'rg': { const r = await installWinget(ctx, 'BurntSushi.ripgrep.MSVC', [], 240000); return r.ok ? { ok: true, detail: 'ripgrep 安装完成' } : { ok: false, detail: 'ripgrep 安装失败' }; }
    case 'jq': { const r = await installWinget(ctx, 'jqlang.jq', [], 240000); return r.ok ? { ok: true, detail: 'jq 安装完成' } : { ok: false, detail: 'jq 安装失败' }; }
    case 'nmap': {
      const r = await installWinget(ctx, 'Insecure.Nmap', [], def.timeoutMs || 180000);
      if (r.timedOut) return { ok: false, detail: 'nmap 下载超时（nmap.org 网络缓慢/不可达）；可稍后重试或手动安装' };
      return r.ok ? { ok: true, detail: 'nmap 安装完成' } : { ok: false, detail: 'nmap 安装失败' };
    }
    case 'curl': {
      const p = findExe('curl.exe', ['C:\\Windows\\System32\\curl.exe']);
      return p ? { ok: true, detail: `curl 已存在 (${p})` } : { ok: false, detail: 'Windows 内置 curl 缺失，请通过系统更新获取' };
    }
    case 'docker': {
      ctx.log('警告：Docker Desktop 体积较大且需要 WSL2，安装后可能要求重启系统。');
      const r = await installWinget(ctx, 'Docker.DockerDesktop', [], def.timeoutMs || 1500000);
      if (r.timedOut) return { ok: false, detail: 'Docker Desktop 安装超时' };
      return r.ok ? { ok: true, detail: 'Docker Desktop 安装完成（可能需要重启/启动 Docker Desktop）' } : { ok: false, detail: 'Docker Desktop 安装失败' };
    }
    case 'playwright': return await installPlaywright(ctx, null);
    default:
      return { ok: false, detail: `不支持的安装 id: ${id}` };
  }
}

export async function installTool(id, ctx) {
  const def = getTool(id);
  if (!def) return { ok: false, detail: '未知工具 id' };
  if (DRY_RUN) {
    ctx.log(`[dry-run] 模拟安装 ${def.name}（${id}），不执行真实命令`);
    await sleep(80);
    return { ok: true, detail: 'dry-run 模拟安装成功' };
  }
  try {
    return isWin ? await installWindows(ctx, def) : await installLinux(ctx, def);
  } catch (err) {
    return { ok: false, detail: `安装异常: ${err?.message || err}` };
  }
}
