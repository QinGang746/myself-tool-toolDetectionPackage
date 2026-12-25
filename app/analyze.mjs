// 项目环境自动分析：读取项目清单/配置，推断需要安装的运行环境与依赖服务。
// 仅读取常见清单文件，不执行项目代码；支持 Go / Node.js / Python / Docker Compose / 常见语言与数据库。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const MAX_FILE_BYTES = 512 * 1024;

function isFile(p) {
  try { return existsSync(p) && statSync(p).isFile(); } catch { return false; }
}

function readText(p, max = MAX_FILE_BYTES) {
  try {
    const st = statSync(p);
    if (!st.isFile() || st.size > max) return null;
    return readFileSync(p, 'utf8');
  } catch { return null; }
}

function extractVer(raw) {
  if (!raw) return '';
  const m = String(raw).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return '';
  return [m[1], m[2], m[3]].filter(Boolean).join('.');
}

function cmpVer(a, b) {
  const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function analyzeProject(inputPath) {
  const rawInput = String(inputPath || '').trim();
  if (!rawInput) return { ok: false, code: 'NO_PATH', message: '请输入项目目录路径' };
  if (/[\x00-\x1f]/.test(rawInput)) return { ok: false, code: 'BAD_PATH', message: '项目路径包含非法字符' };
  const dir = resolve(rawInput);
  let st;
  try { st = statSync(dir); } catch { return { ok: false, code: 'NOT_FOUND', message: `目录不存在: ${dir}` }; }
  if (!st.isDirectory()) return { ok: false, code: 'NOT_DIR', message: `路径不是目录: ${dir}` };

  const stack = [];
  const frameworks = [];
  const files = [];
  const reqList = [];
  const minVersions = {};
  const warnings = [];

  const addStack = (s) => { if (s && !stack.includes(s)) stack.push(s); };
  const addFramework = (s) => { if (s && !frameworks.includes(s)) frameworks.push(s); };
  const usedFile = (p, rel) => { if (!files.includes(rel)) files.push(rel); void p; };

  function mergeReq(item) {
    const idx = reqList.findIndex((r) => r.id === item.id);
    if (idx < 0) {
      reqList.push({
        id: item.id,
        toolId: item.toolId || '',
        name: item.name,
        version: item.version || '',
        minVersion: item.minVersion || '',
        required: item.required !== false,
        supported: item.supported !== false,
        kind: item.supported === false ? 'extra' : 'catalog',
        reasons: [item.reason],
        reason: item.reason,
        hint: item.hint || '',
      });
      return;
    }
    const cur = reqList[idx];
    if (!cur.reasons.includes(item.reason)) cur.reasons.push(item.reason);
    cur.reason = cur.reasons.join('；');
    if (item.required === true) cur.required = true;
    if (item.version) {
      if (!cur.version) cur.version = item.version;
      else if (cmpVer(item.minVersion || item.version, cur.minVersion || cur.version) > 0) {
        cur.version = item.version;
        cur.minVersion = item.minVersion || item.version;
      }
    }
    if (!cur.hint && item.hint) cur.hint = item.hint;
  }

  function addCatalog(id, name, { version = '', minVersion = '', required = true, reason, hint = '' }) {
    mergeReq({ id, toolId: id, name, version, minVersion, required, supported: true, reason, hint });
    if (minVersion) {
      const prev = minVersions[id];
      if (!prev || cmpVer(minVersion, prev) > 0) minVersions[id] = minVersion;
    }
  }

  function addExtra(id, name, { version = '', required = true, reason, hint = '' }) {
    mergeReq({
      id, toolId: '', name, version, minVersion: extractVer(version), required,
      supported: false, reason, hint: hint || '本工具暂不支持自动安装该环境，请参考官方文档手动安装',
    });
  }

  function addDatabaseFromText(text, why) {
    const t = String(text || '').toLowerCase();
    if (/\b(postgres|postgresql|psycopg2?|asyncpg|pgx)\b/.test(t)) {
      addCatalog('postgres', 'PostgreSQL', { required: true, reason: why });
    }
    if (/\b(mysql|mariadb|pymysql|mysqlclient)\b/.test(t)) {
      addExtra('mysql', 'MySQL / MariaDB', { required: true, reason: why, hint: '安装 MySQL/MariaDB 或通过 Docker 运行 MySQL 服务' });
    }
    if (/\bredis\b/.test(t)) {
      addExtra('redis', 'Redis', { required: true, reason: why, hint: '安装 Redis 或通过 Docker 运行 Redis 服务' });
    }
    if (/\b(mongodb|mongo|pymongo|motor)\b/.test(t)) {
      addExtra('mongodb', 'MongoDB', { required: true, reason: why, hint: '安装 MongoDB 或通过 Docker 运行 MongoDB 服务' });
    }
  }

  // ---------- Go ----------
  const goModPath = join(dir, 'go.mod');
  const goMod = readText(goModPath);
  if (goMod !== null) {
    usedFile(goModPath, 'go.mod');
    addStack('Go');
    const modName = (goMod.match(/^module\s+(\S+)/m) || [])[1] || '';
    const goVer = (goMod.match(/^go\s+(\d+\.\d+(?:\.\d+)?)/m) || [])[1] || '';
    const minV = goVer || '1.21';
    addCatalog('go', 'Go 语言', {
      version: `>= ${minV}`, minVersion: minV, required: true,
      reason: `go.mod${modName ? `（module ${modName}）` : ''}${goVer ? ` 声明 go ${goVer}` : ''}`,
    });
  }

  // ---------- Node.js / package.json ----------
  const pkgCandidates = [
    ['package.json', 'package.json'],
    ['web/package.json', 'web/package.json'],
    ['frontend/package.json', 'frontend/package.json'],
    ['client/package.json', 'client/package.json'],
    ['app/package.json', 'app/package.json'],
    ['admin/package.json', 'admin/package.json'],
  ];
  const pkgPaths = [];
  const pkgMergedDeps = {};
  let nodeMin = '';
  let nodeReason = '';
  for (const [rel, label] of pkgCandidates) {
    const p = join(dir, rel);
    const txt = readText(p);
    if (txt === null) continue;
    let pkg;
    try { pkg = JSON.parse(txt); } catch { warnings.push(`${label} 不是合法 JSON，已跳过部分解析`); continue; }
    pkgPaths.push({ rel, pkg });
    usedFile(p, label);
    addStack('Node.js');
    if (!nodeReason) nodeReason = label;
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    Object.assign(pkgMergedDeps, deps);
    const engine = pkg.engines?.node;
    if (engine) {
      const v = extractVer(engine);
      if (v && (!nodeMin || cmpVer(v, nodeMin) > 0)) nodeMin = v;
    }
    const pmField = pkg.packageManager;
    if (pmField) {
      const pmName = String(pmField).split('@')[0];
      const pmVer = extractVer(String(pmField).split('@').slice(1).join('@'));
      if (pmName === 'pnpm') addExtra('pnpm', 'pnpm', { version: pmVer ? `>= ${pmVer}` : '', reason: `${label} packageManager 字段声明 pnpm`, hint: 'corepack enable 或 npm install -g pnpm' });
      if (pmName === 'yarn') addExtra('yarn', 'Yarn', { version: pmVer ? `>= ${pmVer}` : '', reason: `${label} packageManager 字段声明 yarn`, hint: 'corepack enable 或 npm install -g yarn' });
    }
    const frameworkMap = {
      next: 'Next.js', react: 'React', vue: 'Vue', nuxt: 'Nuxt', vite: 'Vite', svelte: 'Svelte',
      '@angular/core': 'Angular', express: 'Express', '@nestjs/core': 'NestJS', koa: 'Koa',
      fastify: 'Fastify', typescript: 'TypeScript', tailwindcss: 'Tailwind CSS',
      electron: 'Electron', reactnative: 'React Native',
    };
    for (const [dep, fw] of Object.entries(frameworkMap)) if (deps[dep]) addFramework(fw);
    if (deps.pg || deps.postgres || deps.sequelize || deps['@prisma/client'] || deps.typeorm) addDatabaseFromText('postgres pg', `package.json 依赖数据库相关包（${label}）`);
    if (deps.mysql2 || deps.mysql) addDatabaseFromText('mysql', `package.json 依赖 mysql 包（${label}）`);
    if (deps.redis || deps.ioredis) addDatabaseFromText('redis', `package.json 依赖 redis 包（${label}）`);
    if (deps.mongoose || deps.mongodb) addDatabaseFromText('mongodb', `package.json 依赖 mongodb 包（${label}）`);
  }
  // .nvmrc / .node-version
  for (const f of ['.nvmrc', '.node-version']) {
    const t = readText(join(dir, f));
    if (t !== null) {
      usedFile(join(dir, f), f);
      const v = extractVer(t);
      if (v && (!nodeMin || cmpVer(v, nodeMin) > 0)) nodeMin = v;
      if (!nodeReason) nodeReason = f;
      addStack('Node.js');
    }
  }
  // lockfiles / packageManager
  const hasPkg = pkgPaths.length > 0;
  if (isFile(join(dir, 'pnpm-lock.yaml'))) {
    usedFile(join(dir, 'pnpm-lock.yaml'), 'pnpm-lock.yaml');
    addExtra('pnpm', 'pnpm', { reason: '存在 pnpm-lock.yaml', hint: 'corepack enable 或 npm install -g pnpm' });
    addStack('Node.js');
  }
  if (isFile(join(dir, 'yarn.lock'))) {
    usedFile(join(dir, 'yarn.lock'), 'yarn.lock');
    addExtra('yarn', 'Yarn', { reason: '存在 yarn.lock', hint: 'corepack enable 或 npm install -g yarn' });
    addStack('Node.js');
  }
  if (hasPkg || isFile(join(dir, 'package-lock.json'))) {
    if (isFile(join(dir, 'package-lock.json'))) usedFile(join(dir, 'package-lock.json'), 'package-lock.json');
    const mv = nodeMin || '20';
    addCatalog('node', 'Node.js + npm', {
      version: `>= ${mv}`, minVersion: mv, required: true,
      reason: `${nodeReason || 'package.json'} 声明 Node.js 运行时${nodeMin ? `（要求 >= ${nodeMin}）` : '（未声明具体版本，按推荐 >= 20）'}`,
    });
  }

  // ---------- Python ----------
  let pythonReason = '';
  let pythonMin = '';
  for (const f of ['requirements.txt', 'requirements-dev.txt', 'dev-requirements.txt', 'pyproject.toml', 'Pipfile', 'setup.py', 'manage.py', '.python-version', 'runtime.txt']) {
    const p = join(dir, f);
    const t = readText(p);
    if (t === null) continue;
    usedFile(p, f);
    addStack('Python');
    if (!pythonReason) pythonReason = f;
    if (f === 'pyproject.toml') {
      const m = t.match(/requires-python\s*=\s*["']([^"']+)["']/);
      if (m) { const v = extractVer(m[1]); if (v && (!pythonMin || cmpVer(v, pythonMin) > 0)) pythonMin = v; }
      const depsMatch = t.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
      if (depsMatch) {
        const depsText = depsMatch[1].toLowerCase();
        if (/django/.test(depsText)) addFramework('Django');
        if (/flask/.test(depsText)) addFramework('Flask');
        if (/fastapi/.test(depsText)) addFramework('FastAPI');
        addDatabaseFromText(depsText, `pyproject.toml 依赖包含数据库客户端`);
      }
    }
    if (f === '.python-version' || f === 'runtime.txt') {
      const v = extractVer(t);
      if (v && (!pythonMin || cmpVer(v, pythonMin) > 0)) pythonMin = v;
    }
    if (f.startsWith('requirements')) {
      const lower = t.toLowerCase();
      if (/(^|\n)\s*django[=<>~!]?/.test(lower)) addFramework('Django');
      if (/(^|\n)\s*flask[=<>~!]?/.test(lower)) addFramework('Flask');
      if (/(^|\n)\s*fastapi[=<>~!]?/.test(lower)) addFramework('FastAPI');
      if (/(^|\n)\s*(scrapy|celery|airflow|streamlit)[=<>~!]?/.test(lower)) addFramework('Python 应用框架');
      addDatabaseFromText(lower, `${f} 包含数据库客户端依赖`);
    }
  }
  if (stack.includes('Python')) {
    const mv = pythonMin || '3.8';
    addCatalog('python', 'Python 3', {
      version: `>= ${mv}`, minVersion: mv, required: true,
      reason: `${pythonReason} 声明 Python 运行时${pythonMin ? `（要求 >= ${pythonMin}）` : ''}`,
    });
  }

  // ---------- Docker / docker-compose ----------
  let composeFile = '';
  for (const f of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
    if (isFile(join(dir, f))) { composeFile = f; break; }
  }
  if (composeFile) {
    const txt = readText(join(dir, composeFile)) || '';
    usedFile(join(dir, composeFile), composeFile);
    addStack('Docker Compose');
    addCatalog('docker', 'Docker + Compose', {
      required: true,
      reason: `存在 ${composeFile}（容器化运行依赖）`,
    });
    const lower = txt.toLowerCase();
    const serviceHints = [
      ['postgres', 'postgres', 'PostgreSQL', true],
      ['postgresql', 'postgres', 'PostgreSQL', true],
      ['mysql', 'mysql', 'MySQL / MariaDB', false],
      ['mariadb', 'mysql', 'MySQL / MariaDB', false],
      ['redis', 'redis', 'Redis', false],
      ['mongo', 'mongodb', 'MongoDB', false],
      ['rabbitmq', 'rabbitmq', 'RabbitMQ', false],
      ['kafka', 'kafka', 'Kafka', false],
      ['elasticsearch', 'elasticsearch', 'Elasticsearch', false],
      ['opensearch', 'opensearch', 'OpenSearch', false],
      ['minio', 'minio', 'MinIO', false],
      ['clickhouse', 'clickhouse', 'ClickHouse', false],
    ];
    const seen = new Set();
    for (const [needle, id, name, catalog] of serviceHints) {
      if (!new RegExp(`(^|[^a-z])${needle}([^a-z]|$)`).test(lower)) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      const reason = `${composeFile} 包含 ${name} 服务/镜像`;
      if (catalog) addCatalog(id, name, { required: true, reason });
      else addExtra(id, name, { required: true, reason, hint: `请安装 ${name}，或直接通过 Docker Compose 启动该服务` });
    }
  }
  if (isFile(join(dir, 'Dockerfile'))) {
    usedFile(join(dir, 'Dockerfile'), 'Dockerfile');
    addCatalog('docker', 'Docker + Compose', {
      required: false,
      reason: '存在 Dockerfile（容器化构建/运行，可选）',
    });
  }

  // ---------- .env examples / schema ----------
  for (const f of ['.env.example', '.env.sample', '.env.template', 'config.example.json']) {
    const t = readText(join(dir, f));
    if (t === null) continue;
    usedFile(join(dir, f), f);
    addDatabaseFromText(t, `${f} 包含数据库连接配置`);
  }
  // prisma schema provider
  for (const rel of ['prisma/schema.prisma', 'db/schema.prisma']) {
    const t = readText(join(dir, rel));
    if (t !== null) {
      usedFile(join(dir, rel), rel);
      if (/provider\s*=\s*"postgres(ql)?"/i.test(t)) addCatalog('postgres', 'PostgreSQL', { required: true, reason: `${rel} 使用 postgresql provider` });
      if (/provider\s*=\s*"mysql"/i.test(t)) addExtra('mysql', 'MySQL / MariaDB', { required: true, reason: `${rel} 使用 mysql provider`, hint: '安装 MySQL/MariaDB 或使用 Docker 服务' });
      addDatabaseFromText(t, `${rel} 数据库配置`);
    }
  }

  // ---------- other languages / ecosystems ----------
  const pom = readText(join(dir, 'pom.xml'));
  if (pom !== null) {
    usedFile(join(dir, 'pom.xml'), 'pom.xml');
    addStack('Java');
    addExtra('java', 'Java JDK', { required: true, reason: 'pom.xml 声明 Maven/Java 项目', hint: '安装 JDK 17+（如 Temurin）与 Maven' });
    addExtra('maven', 'Maven', { required: true, reason: '存在 pom.xml', hint: '安装 Maven 或使用 mvnw 包装器' });
  }
  for (const f of ['build.gradle', 'build.gradle.kts']) {
    if (readText(join(dir, f)) !== null) {
      usedFile(join(dir, f), f);
      addStack('Java/Kotlin');
      addExtra('java', 'Java JDK', { required: true, reason: `存在 ${f}`, hint: '安装 JDK 17+（如 Temurin）' });
      addExtra('gradle', 'Gradle', { required: true, reason: `存在 ${f}`, hint: '安装 Gradle 或使用 gradlew 包装器' });
    }
  }
  if (readText(join(dir, 'Cargo.toml')) !== null) {
    usedFile(join(dir, 'Cargo.toml'), 'Cargo.toml');
    addStack('Rust');
    addExtra('rust', 'Rust / Cargo', { required: true, reason: '存在 Cargo.toml', hint: '通过 rustup 安装 Rust 工具链（https://rustup.rs）' });
  }
  if (readText(join(dir, 'Gemfile')) !== null) {
    usedFile(join(dir, 'Gemfile'), 'Gemfile');
    addStack('Ruby');
    addExtra('ruby', 'Ruby / Bundler', { required: true, reason: '存在 Gemfile', hint: '安装 Ruby 与 Bundler' });
  }
  if (readText(join(dir, 'composer.json')) !== null) {
    usedFile(join(dir, 'composer.json'), 'composer.json');
    addStack('PHP');
    addExtra('php', 'PHP / Composer', { required: true, reason: '存在 composer.json', hint: '安装 PHP 与 Composer' });
  }
  let dotnetFound = false;
  try {
    for (const name of ['Directory.Build.props', 'global.json']) {
      if (isFile(join(dir, name))) {
        usedFile(join(dir, name), name);
        if (name === 'global.json') dotnetFound = true;
      }
    }
    const entries = statSync(dir).isDirectory() ? readdirSafe(dir) : [];
    for (const e of entries) {
      if (/\.(csproj|sln|fsproj)$/i.test(e)) {
        usedFile(join(dir, e), e);
        addStack('.NET');
        addExtra('dotnet', '.NET SDK', { required: true, reason: `存在 ${e}`, hint: '安装 .NET SDK（https://dot.net）' });
        break;
      }
    }
    if (dotnetFound && !stack.includes('.NET')) {
      addStack('.NET');
      addExtra('dotnet', '.NET SDK', { required: true, reason: '存在 global.json', hint: '安装 .NET SDK（https://dot.net）' });
    }
  } catch { /* ignore */ }

  // .tool-versions (asdf) version hints
  const toolVersions = readText(join(dir, '.tool-versions'));
  if (toolVersions !== null) {
    usedFile(join(dir, '.tool-versions'), '.tool-versions');
    for (const line of toolVersions.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 2) continue;
      const [tool, ver] = parts;
      if (tool === 'golang' || tool === 'go') {
        addCatalog('go', 'Go 语言', { version: `>= ${ver}`, minVersion: extractVer(ver), required: true, reason: `.tool-versions 指定 ${tool} ${ver}` });
      } else if (tool === 'nodejs' || tool === 'node') {
        if (!minVersions.node) addCatalog('node', 'Node.js + npm', { version: `>= ${ver}`, minVersion: extractVer(ver), required: true, reason: `.tool-versions 指定 ${tool} ${ver}` });
      } else if (tool === 'python') {
        if (!minVersions.python) addCatalog('python', 'Python 3', { version: `>= ${ver}`, minVersion: extractVer(ver), required: true, reason: `.tool-versions 指定 python ${ver}` });
      }
    }
  }

  // README hints for databases not caught by manifests (only if no DB requirement yet)
  const hasDb = reqList.some((r) => ['postgres', 'mysql', 'redis', 'mongodb'].includes(r.id));
  if (!hasDb) {
    for (const f of ['README.md', 'README.txt', 'README']) {
      const t = readText(join(dir, f), 200 * 1024);
      if (t === null) continue;
      const lower = t.toLowerCase();
      const hits = [];
      if (/postgres|postgresql/.test(lower)) hits.push('postgres');
      if (/mysql|mariadb/.test(lower)) hits.push('mysql');
      if (/redis/.test(lower)) hits.push('redis');
      if (/mongodb/.test(lower)) hits.push('mongodb');
      if (hits.length) {
        usedFile(join(dir, f), f);
        if (hits.includes('postgres')) addCatalog('postgres', 'PostgreSQL', { required: true, reason: `${f} 提及 PostgreSQL` });
        if (hits.includes('mysql')) addExtra('mysql', 'MySQL / MariaDB', { required: true, reason: `${f} 提及 MySQL`, hint: '安装 MySQL/MariaDB 或使用 Docker' });
        if (hits.includes('redis')) addExtra('redis', 'Redis', { required: true, reason: `${f} 提及 Redis`, hint: '安装 Redis 或使用 Docker' });
        if (hits.includes('mongodb')) addExtra('mongodb', 'MongoDB', { required: true, reason: `${f} 提及 MongoDB`, hint: '安装 MongoDB 或使用 Docker' });
      }
      break;
    }
  }

  // 如果完全没识别到任何环境
  if (reqList.length === 0) {
    warnings.push('未识别到常见项目清单（go.mod / package.json / requirements.txt / pyproject.toml / docker-compose.yml 等）；请确认该目录是项目根目录');
  }

  // order: required first, catalog before extra, preserve insertion order otherwise
  const orderReq = (r) => (r.required ? 0 : 2) + (r.supported ? 0 : 1);
  const requirements = reqList
    .map((r, i) => ({ ...r, _i: i }))
    .sort((a, b) => (orderReq(a) - orderReq(b)) || (a._i - b._i))
    .map(({ _i, ...r }) => r);

  return {
    ok: true,
    project: {
      path: dir,
      name: basename(dir) || dir,
      stack,
      frameworks: frameworks.slice(0, 12),
      files,
    },
    requirements,
    toolIds: [...new Set(requirements.filter((r) => r.supported && r.toolId).map((r) => r.toolId))],
    minVersions,
    summary: {
      total: requirements.length,
      required: requirements.filter((r) => r.required).length,
      supported: requirements.filter((r) => r.supported).length,
      extras: requirements.filter((r) => !r.supported).length,
    },
    warnings,
  };
}

function readdirSafe(dir) {
  try { return readdirSync(dir); } catch { return []; }
}
