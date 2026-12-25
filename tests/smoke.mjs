// 冒烟测试：启动 Web 服务（dry-run 安装模式），验证静态资源 / 令牌鉴权 / 检查 / 安装任务 / 取消。
// 运行：node tests/smoke.mjs
process.env.ENVKIT_DRY_RUN = '1';

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { startServer } = await import('../app/server.mjs');

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TOKEN = 'smoke-token-0001';
let srv;

async function api(path, body = {}, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (!opts.noToken) headers['X-App-Token'] = TOKEN;
  const res = await fetch(`${srv.url}/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  return { status: res.status, data };
}

async function waitJob(id, { until = (j) => j.status !== 'running', timeoutMs = 8000 } = {}) {
  const start = Date.now();
  let since = 0;
  const seen = [];
  let job = null;
  while (Date.now() - start < timeoutMs) {
    const r = await api('job', { id, since });
    if (r.data.job) {
      job = r.data.job;
      for (const l of job.lines || []) seen.push(l);
      since = job.cursor;
      if (until(job)) return { job, lines: seen };
    }
    await sleep(50);
  }
  return { job, lines: seen };
}

const themeCfgDir = mkdtempSync(join(tmpdir(), 'envkit-theme-cfg-'));
const themeCfgPath = join(themeCfgDir, 'config', 'themes.json');

try {
  srv = await startServer({ port: 0, token: TOKEN, quiet: true, configPath: themeCfgPath });
  console.log('EnvKit smoke test');

  // static + token injection
  const home = await fetch(`${srv.url}/`);
  const html = await home.text();
  check('GET / returns 200', home.status === 200);
  check('index injects app token', html.includes(TOKEN) && html.includes('meta name="app-token"'));
  check('index has title', html.includes('EnvKit 环境工具箱'));
  check('index has sidebar nav views', ['data-view="overview"', 'data-view="project"', 'data-view="downloads"', 'data-view="logs"', 'data-view="about"'].every((s) => html.includes(s)));
  check('index has no external CDN', !/(src|href)=["']https?:\/\//i.test(html));
  check('index has download view', html.includes('id="dl-table"') && html.includes('id="btn-set-save-dir"'));
  check('index has theme switcher & editor', html.includes('data-theme-choice="azure"') && html.includes('data-theme-choice="celery"') && html.includes('data-theme-choice="skyblue"') && html.includes('id="theme-editor-modal"'));
  check('index has sidebar resizer', html.includes('id="sidebar-resizer"') && html.includes('aria-orientation="vertical"'));
  const css = await fetch(`${srv.url}/app.css`);
  check('app.css served', css.status === 200 && (await css.text()).includes('--brand'));
  const js = await fetch(`${srv.url}/app.js`);
  check('app.js served', js.status === 200 && (await js.text()).includes('/api/'));

  // auth
  const noTok = await api('state', {}, { noToken: true });
  check('API without token -> 401', noTok.status === 401);
  const badOrigin = await api('state', {}, { headers: { Origin: 'http://evil.example' } });
  check('API bad origin -> 403', badOrigin.status === 403);

  // state
  const st = await api('state');
  check('state ok', st.status === 200 && st.data.ok === true);
  const tools = st.data.tools || [];
  const ids = tools.map((t) => t.id);
  check('state lists tools', tools.length >= 11 && ['go', 'node', 'postgres', 'git', 'jq', 'rg', 'curl'].every((id) => ids.includes(id)));
  check('state dryRun true', st.data.dryRun === true);
  check('tool defs have fields', tools.every((t) => t.id && t.name && t.category && typeof t.required === 'boolean'));

  // theme config APIs + themes.json persistence
  check('state exposes theme config', st.data.theme === 'azure' && st.data.themes?.azure?.['--bg'] === '#F3F7FB' && st.data.themes?.azure?.['--meta-pill-bg'] === '#FFFFFF' && st.data.themeConfigPath === themeCfgPath);
  const thBad = await api('settings/theme', { theme: '__nope__' });
  check('theme switch unknown -> 400', thBad.status === 400 && thBad.data.ok === false);
  const thSet = await api('settings/theme', { theme: 'celery' });
  check('theme switch updates & writes file', thSet.status === 200 && thSet.data.theme === 'celery' && existsSync(themeCfgPath));
  const thColorBad = await api('settings/theme-colors', { theme: 'celery', colors: { '--bg': 'red' } });
  check('theme color invalid -> 400', thColorBad.status === 400 && thColorBad.data.ok === false);
  const thColor = await api('settings/theme-colors', { theme: 'celery', colors: { '--bg': '#112233', '--topbar-bg': '#445566' } });
  check('theme colors save', thColor.status === 200 && thColor.data.colors?.['--bg'] === '#112233' && thColor.data.colors?.['--topbar-bg'] === '#445566');
  const savedThemeFile = JSON.parse(readFileSync(themeCfgPath, 'utf8'));
  check('themes.json persisted', savedThemeFile.theme === 'celery' && savedThemeFile.themes?.celery?.['--bg'] === '#112233' && savedThemeFile.themes?.celery?.['--topbar-bg'] === '#445566');
  const st2 = await api('state');
  check('state reflects saved theme', st2.data.theme === 'celery' && st2.data.themes?.celery?.['--bg'] === '#112233');

  // check subset
  const chk = await api('check', { ids: ['node', '__nope__'] });
  check('check subset returns 2', chk.status === 200 && chk.data.results?.length === 2);
  const nodeRes = chk.data.results.find((r) => r.id === 'node');
  const badRes = chk.data.results.find((r) => r.id === '__nope__');
  check('check node has level/detail', Boolean(nodeRes && ['OK', 'WARN', 'FAIL'].includes(nodeRes.level) && nodeRes.detail));
  check('check unknown -> FAIL', badRes?.level === 'FAIL');
  check('check summary totals', chk.data.summary?.total === 2 && (chk.data.summary.ok + chk.data.summary.warn + chk.data.summary.fail) === 2);

  // check all (empty ids)
  const all = await api('check', { ids: [] });
  check('check all returns every tool', all.status === 200 && all.data.results?.length === tools.length);

  // install job (dry-run) + busy guard + polling cursor
  const inst = await api('install', { ids: ['jq', 'rg'] });
  check('install starts job', inst.status === 200 && inst.data.ok === true && inst.data.job?.status === 'running');
  const busy = await api('install', { ids: ['go'] });
  check('second install while running -> 409 BUSY', busy.status === 409 && busy.data.code === 'BUSY');
  const { job, lines } = await waitJob(inst.data.job.id);
  check('job completes', job?.status === 'done', JSON.stringify(job?.status));
  check('job results ok (dry-run)', job?.results?.length === 2 && job.results.every((r) => r.ok));
  const lineIdx = lines.map((l) => l.i);
  check('job lines streamed without duplicates', new Set(lineIdx).size === lineIdx.length && lines.length > 0);
  const logText = lines.map((l) => l.t).join('\n');
  check('job log has dry-run marker & finish', logText.includes('[dry-run]') && logText.includes('安装任务结束'));

  // cancel flow
  const inst2 = await api('install', { ids: ['jq', 'rg', 'go'] });
  check('cancel setup job started', inst2.status === 200);
  await sleep(20);
  const cancel = await api('job/cancel', { id: inst2.data.job.id });
  check('cancel returns job', cancel.status === 200 && cancel.data.ok === true);
  const { job: cjob } = await waitJob(inst2.data.job.id, { timeoutMs: 5000 });
  check('job ends cancelled', cjob?.status === 'cancelled', JSON.stringify(cjob?.status));

  // missing job
  const none = await api('job', { id: 'no-such-job' });
  check('unknown job returns null', none.status === 200 && none.data.job === null);

  // offline installer download (dry-run) — Windows specs only
  if (process.platform === 'win32') {
    check('state exposes downloadSpecs', Boolean(st.data.downloadSpecs?.jq && st.data.downloadSpecs?.go));
    const dlNoSpec = await api('download', { ids: ['curl'] });
    check('download without spec -> 400 NO_SPEC', dlNoSpec.status === 400 && dlNoSpec.data.code === 'NO_SPEC');
    const dlBadDir = await api('download', { ids: ['jq'], dir: '../evil' });
    check('download bad dir -> 400 BAD_DIR', dlBadDir.status === 400 && dlBadDir.data.code === 'BAD_DIR');
    const dl = await api('download', { ids: ['jq', 'rg'] });
    check('download starts job', dl.status === 200 && dl.data.job?.type === 'download' && dl.data.job?.status === 'running');
    const busy2 = await api('install', { ids: ['go'] });
    check('install while download running -> 409 BUSY', busy2.status === 409 && busy2.data.code === 'BUSY');
    const { job: djob, lines: dlines } = await waitJob(dl.data.job.id);
    check('download job completes', djob?.status === 'done' && djob?.results?.length === 2 && djob.results.every((r) => r.ok));
    const dlog = dlines.map((l) => l.t).join('\n');
    check('download log has dry-run & finish', dlog.includes('[dry-run]') && dlog.includes('下载任务结束'));

    // absolute custom directory (folder picker/manual input)
    const absDir = join(tmpdir(), 'envkit-smoke-dl');
    const dlAbs = await api('download', { ids: ['jq'], dir: absDir });
    const { job: ajob } = await waitJob(dlAbs.data.job?.id);
    check('download accepts absolute dir', dlAbs.status === 200 && ajob?.status === 'done' && ajob?.results?.[0]?.ok && ajob?.dir === absDir);

    // installed-package file status in save dir
    const df = await api('download-files', { dir: absDir });
    check('download-files reports specs', df.status === 200 && df.data.ok === true && df.data.dir === absDir && Boolean(df.data.files?.go) && typeof df.data.files.go.exists === 'boolean');
    const dfBad = await api('download-files', { dir: '../evil' });
    check('download-files bad dir -> 400 BAD_DIR', dfBad.status === 400 && dfBad.data.code === 'BAD_DIR');
  } else {
    console.log('  skip download tests (Windows-only offline installer specs)');
  }

  // project analysis
  const fixture = mkdtempSync(join(tmpdir(), 'envkit-analyze-'));
  try {
    writeFileSync(join(fixture, 'go.mod'), 'module example.com/demo\n\ngo 1.22.0\n');
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({
      name: 'demo-web', engines: { node: '>=20' },
      dependencies: { next: '15.0.0', react: '19.0.0', pg: '8.13.0' },
    }));
    writeFileSync(join(fixture, 'requirements.txt'), 'fastapi==0.115.0\npsycopg2-binary==2.9.9\nredis==5.0.0\n');
    writeFileSync(join(fixture, 'docker-compose.yml'), 'services:\n  db:\n    image: mysql:8.0\n  cache:\n    image: redis:7\n');
    writeFileSync(join(fixture, '.env.example'), 'DATABASE_URL=postgres://u:p@localhost:5432/app\nREDIS_URL=redis://localhost:6379\n');
    writeFileSync(join(fixture, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const an = await api('analyze', { path: fixture });
    check('analyze ok', an.status === 200 && an.data.ok === true, JSON.stringify(an.data).slice(0, 200));
    const stack = an.data.project?.stack || [];
    check('analyze detects stacks', ['Go', 'Node.js', 'Python', 'Docker Compose'].every((s) => stack.includes(s)), JSON.stringify(stack));
    check('analyze detects catalog tools', ['go', 'node', 'python', 'postgres', 'docker'].every((id) => (an.data.toolIds || []).includes(id)), JSON.stringify(an.data.toolIds));
    const reqIds = (an.data.requirements || []).map((r) => r.id);
    check('analyze detects extras mysql & pnpm', reqIds.includes('mysql') && reqIds.includes('pnpm'), JSON.stringify(reqIds));
    const goReq = (an.data.requirements || []).find((r) => r.id === 'go');
    check('analyze keeps go version from go.mod', goReq?.minVersion === '1.22.0' && an.data.minVersions?.go === '1.22.0');
    check('analyze keeps node requirement', an.data.minVersions?.node === '20');
    const pyFw = an.data.project?.frameworks || [];
    check('analyze detects frameworks', ['Next.js', 'React', 'FastAPI'].every((f) => pyFw.includes(f)), JSON.stringify(pyFw));
    check('analyze includes evidence files', (an.data.project?.files || []).includes('go.mod') && (an.data.project?.files || []).includes('package.json'));

    const anMissing = await api('analyze', { path: join(fixture, 'not-exist-dir') });
    check('analyze missing dir -> 404', anMissing.status === 404 && anMissing.data.ok === false);
    const anEmpty = await api('analyze', { path: '' });
    check('analyze empty path -> 400', anEmpty.status === 400 && anEmpty.data.code === 'NO_PATH');

    // requirement override in check
    const chkOverride = await api('check', { ids: ['go'], requirements: { go: '99.0.0' } });
    const gr = chkOverride.data.results?.find((r) => r.id === 'go');
    check('check honors requirement override', chkOverride.status === 200 && gr?.level === 'FAIL' && String(gr?.detail).includes('99.0.0'));
  } finally {
    try { rmSync(fixture, { recursive: true, force: true }); } catch { /* ignore */ }
  }
} catch (err) {
  failed++;
  console.error('  FAIL unexpected error:', err);
} finally {
  if (srv) await srv.close();
  try { rmSync(themeCfgDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nSUMMARY: passed=${passed} failed=${failed}`);
if (failed > 0) process.exit(1);
