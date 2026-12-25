(() => {
  'use strict';

  const token = document.querySelector('meta[name="app-token"]')?.content || '';
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  const els = {
    sidebar: $('#sidebar'),
    backdrop: $('#sidebar-backdrop'),
    menuBtn: $('#menuBtn'),
    pageTitle: $('#page-title'),
    pageSub: $('#page-sub'),
    metaDry: $('#meta-dry'),
    metaSummaryPill: $('#meta-summary-pill'),
    navCheckedCount: $('#nav-checked-count'),
    navProjectCount: $('#nav-project-count'),
    navDlCount: $('#nav-dl-count'),
    navLogDot: $('#nav-log-dot'),
    platform: $('#meta-platform'),
    node: $('#meta-node'),
    footerNote: $('#footer-note'),
    sumTotal: $('#sum-total'),
    sumTotalSub: $('#sum-total-sub'),
    sumOk: $('#sum-ok'),
    sumWarn: $('#sum-warn'),
    sumFail: $('#sum-fail'),
    sumJob: $('#sum-job'),
    sumJobSub: $('#sum-job-sub'),
    toolGroups: $('#tool-groups'),
    toolsSub: $('#tools-sub'),
    selectedCount: $('#selected-count'),
    projectPath: $('#project-path'),
    btnPickProject: $('#btn-pick-project'),
    btnAnalyze: $('#btn-analyze'),
    projectResult: $('#project-result'),
    projectBadge: $('#project-badge'),
    dlTable: $('#dl-table'),
    dlCountBadge: $('#dl-count-badge'),
    dlCurrentDir: $('#dl-current-dir'),
    btnSetSaveDir: $('#btn-set-save-dir'),
    btnResetSaveDir: $('#btn-reset-save-dir'),
    btnDlSelectAll: $('#btn-dl-select-all'),
    btnDlClear: $('#btn-dl-clear'),
    btnDlSelected: $('#btn-dl-selected'),
    btnDlMissing: $('#btn-dl-missing'),
    logBody: $('#log-body'),
    logSub: $('#log-sub'),
    jobBanner: $('#job-banner'),
    jobTitle: $('#job-title'),
    jobDetail: $('#job-detail'),
    btnSelectAll: $('#btn-select-all'),
    btnClear: $('#btn-clear'),
    btnSelectMissing: $('#btn-select-missing'),
    btnCheckSelected: $('#btn-check-selected'),
    btnCheckAll: $('#btn-check-all'),
    btnInstallSelected: $('#btn-install-selected'),
    btnInstallMissing: $('#btn-install-missing'),
    btnDownloadSelected: $('#btn-download-selected'),
    btnDownloadMissing: $('#btn-download-missing'),
    btnCancelJob: $('#btn-cancel-job'),
    btnCopyLog: $('#btn-copy-log'),
    btnClearLog: $('#btn-clear-log'),
    confirmModal: $('#confirm-modal'),
    confirmTitle: $('#confirm-title'),
    confirmDesc: $('#confirm-desc'),
    confirmList: $('#confirm-list'),
    confirmNote: $('#confirm-note'),
    confirmDirRow: $('#confirm-dir-row'),
    confirmDirInput: $('#confirm-dir-input'),
    btnPickDir: $('#btn-pick-dir'),
    btnDirDefault: $('#btn-dir-default'),
    dirHint: $('#dir-hint'),
    confirmCancel: $('#confirm-cancel'),
    confirmOk: $('#confirm-ok'),
    toastWrap: $('#toast-wrap'),
  };

  const state = {
    view: 'overview',
    platform: '',
    dryRun: false,
    tools: [],
    downloadSpecs: {},
    downloadDir: 'downloads',
    defaultDownloadDir: '',
    dlSelected: new Set(),
    downloadFiles: {},
    dlFilesDir: '',
    dlFilesLoading: false,
    projectAnalysis: null,
    projectMinVersions: {},
    selected: new Set(),
    results: new Map(),
    checking: false,
    job: null,
    jobPollTimer: null,
    logCount: 0,
    logUnread: false,
    confirmAction: null,
  };

  const VIEWS = {
    overview: { title: '环境体检', sub: '本地工具检查 · 一键安装 · 分批执行' },
    project: { title: '项目分析', sub: '输入任意项目目录，自动识别技术栈并列出所需运行环境' },
    downloads: { title: '离线安装包', sub: '选择保存目录 · 批量下载 · 拷贝到离线机器' },
    logs: { title: '执行日志', sub: '检查 / 安装 / 下载的实时输出与进度' },
    about: { title: '使用说明', sub: 'EnvKit 功能概览与离线运行方式' },
  };

  const CATEGORY_ORDER = ['构建必需', '运行必需', '构建工具', '推荐工具', '可选工具'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS_DL_DIR = 'envkit.downloadDir';
  const LS_PROJECT = 'envkit.projectPath';

  async function api(path, body = {}) {
    const res = await fetch(`/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Token': token },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || `请求失败 (${res.status})`);
      err.code = data.code;
      err.data = data;
      throw err;
    }
    return data;
  }

  function toast(message, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = message;
    els.toastWrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .25s';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  // ---------- navigation ----------
  function closeSidebar() {
    els.sidebar.classList.remove('open');
    els.backdrop.classList.remove('open');
  }

  function setView(name, opts = {}) {
    if (!VIEWS[name]) name = 'overview';
    state.view = name;
    $$('.nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    const meta = VIEWS[name];
    els.pageTitle.textContent = meta.title;
    els.pageSub.textContent = meta.sub;
    closeSidebar();
    if (name === 'logs') {
      state.logUnread = false;
      els.navLogDot.hidden = !jobRunning();
      els.navLogDot.classList.toggle('pulse', jobRunning());
    }
    if (name === 'downloads') {
      renderDownloads();
      void ensureDownloadStatuses();
      void refreshDownloadFiles();
    }
    if (opts.updateHash !== false) {
      try { history.replaceState(null, '', `#${name}`); } catch { /* ignore */ }
    }
  }

  function updateNav() {
    els.navCheckedCount.textContent = state.results.size ? `${state.results.size}/${state.tools.length}` : '';
    const p = state.projectAnalysis?.summary;
    els.navProjectCount.textContent = p && p.total ? String(p.total) : '';
    const specCount = Object.keys(state.downloadSpecs).length;
    els.navDlCount.textContent = specCount ? String(specCount) : '';
    const running = jobRunning();
    els.navLogDot.hidden = !(running || state.logUnread);
    els.navLogDot.classList.toggle('pulse', running);
  }

  function jobRunning() {
    return Boolean(state.job && state.job.status === 'running');
  }

  function setRunningFlags() {
    if (els.metaSummaryPill) {
      els.metaSummaryPill.textContent = jobRunning()
        ? (state.job.type === 'download' ? '正在下载安装包…' : '正在执行安装…')
        : summaryPillText();
    }
    updateNav();
  }

  function updateButtons() {
    const busy = jobRunning() || state.checking;
    for (const b of [els.btnSelectMissing, els.btnCheckSelected, els.btnCheckAll, els.btnInstallSelected, els.btnInstallMissing, els.btnDownloadSelected, els.btnDownloadMissing]) {
      b.disabled = busy;
    }
    for (const b of [els.btnDlSelectAll, els.btnDlClear, els.btnDlSelected, els.btnDlMissing]) {
      b.disabled = busy;
    }
    for (const b of $$('[data-dl-one]')) b.disabled = busy;
    els.btnSelectAll.disabled = false;
    els.btnClear.disabled = false;
    els.btnCancelJob.hidden = !jobRunning();
    els.btnCancelJob.disabled = false;
    setRunningFlags();
  }

  function updateSelectedCount() {
    els.selectedCount.textContent = `已选 ${state.selected.size} 项`;
  }

  function summaryPillText() {
    const results = [...state.results.values()];
    if (results.length === 0) return '尚未检查';
    const ok = results.filter((r) => r.level === 'OK').length;
    const warn = results.filter((r) => r.level === 'WARN').length;
    const fail = results.filter((r) => r.level === 'FAIL').length;
    return `正常 ${ok} · 警告 ${warn} · 失败 ${fail}`;
  }

  function updateSummary() {
    const results = [...state.results.values()];
    if (results.length === 0) {
      els.sumTotal.textContent = '—';
      els.sumTotalSub.textContent = '尚未检查';
      els.sumOk.textContent = '—';
      els.sumWarn.textContent = '—';
      els.sumFail.textContent = '—';
    } else {
      const ok = results.filter((r) => r.level === 'OK').length;
      const warn = results.filter((r) => r.level === 'WARN').length;
      const fail = results.filter((r) => r.level === 'FAIL').length;
      els.sumTotal.textContent = String(results.length);
      els.sumTotalSub.textContent = `共 ${state.tools.length} 项工具`;
      els.sumOk.textContent = String(ok);
      els.sumWarn.textContent = String(warn);
      els.sumFail.textContent = String(fail);
      renderProjectAnalysis();
    }
    if (els.metaSummaryPill) els.metaSummaryPill.textContent = summaryPillText();
    updateJobSummary();
    updateNav();
  }

  function updateJobSummary() {
    if (jobRunning()) {
      const total = state.job.ids?.length || 0;
      const cur = state.job.currentId || '';
      const isDl = state.job.type === 'download';
      els.sumJob.textContent = isDl ? '下载中' : '安装中';
      els.sumJobSub.textContent = `${Math.min((state.job.currentIndex || 0) + 1, total)}/${total}${cur ? ' · ' + cur : ''}`;
    } else if (state.job && state.job.status === 'done') {
      const ok = (state.job.results || []).filter((r) => r.ok).length;
      const total = state.job.ids?.length || 0;
      const isDl = state.job.type === 'download';
      els.sumJob.textContent = ok === total ? (isDl ? '下载完成' : '安装完成') : '部分失败';
      els.sumJobSub.textContent = `成功 ${ok} / ${total}`;
    } else if (state.job && state.job.status === 'cancelled') {
      els.sumJob.textContent = '已取消';
      els.sumJobSub.textContent = '任务已终止';
    } else if (state.job && state.job.status === 'error') {
      els.sumJob.textContent = '任务失败';
      els.sumJobSub.textContent = state.job.error || '请查看日志';
    } else {
      els.sumJob.textContent = '空闲';
      els.sumJobSub.textContent = '等待操作';
    }
    if (els.metaSummaryPill && jobRunning()) {
      els.metaSummaryPill.textContent = state.job.type === 'download' ? '正在下载安装包…' : '正在执行安装…';
    }
  }

  // ---------- tools ----------
  function renderTools() {
    const groups = new Map();
    for (const t of state.tools) {
      if (!groups.has(t.category)) groups.set(t.category, []);
      groups.get(t.category).push(t);
    }
    const cats = [...groups.keys()].sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const html = [];
    for (const cat of cats) {
      const items = groups.get(cat);
      const rows = items.map((t) => {
        const checked = state.selected.has(t.id);
        const r = state.results.get(t.id);
        let badge = '<span class="status-badge pending">未检查</span>';
        let detail = '';
        if (r) {
          const cls = r.level === 'OK' ? 'ok' : r.level === 'FAIL' ? 'fail' : 'warn';
          badge = `<span class="status-badge ${cls}">${esc(r.level)}</span>`;
          detail = `<span class="status-detail" title="${esc(r.detail)}">${esc(r.detail)}</span>`;
        }
        return `
          <label class="tool-row${checked ? ' checked' : ''}" data-id="${esc(t.id)}">
            <input type="checkbox" ${checked ? 'checked' : ''} aria-label="选择 ${esc(t.name)}">
            <span class="tool-main">
              <span class="tool-name-line">
                <span class="tool-name">${esc(t.name)}</span>
                ${t.req ? `<span class="tool-req">${esc(t.req)}</span>` : ''}
                ${t.required ? '<span class="tool-tag">必需</span>' : ''}
              </span>
              <span class="tool-desc">${esc(t.desc)}</span>
            </span>
            <span class="tool-status">${badge}${detail}</span>
          </label>`;
      }).join('');
      html.push(`<section class="tool-block">
        <div class="tool-block-head"><span>${esc(cat)}</span><span class="tool-block-count">${items.length}</span></div>
        <div class="tool-block-body">${rows}</div>
      </section>`);
    }
    els.toolGroups.innerHTML = html.length ? html.join('') : '<div class="loading">暂无工具定义</div>';
    els.toolsSub.textContent = `共 ${state.tools.length} 项工具 · 勾选后执行分批检查或安装`;
    updateSelectedCount();
  }

  // ---------- project analysis ----------
  function renderProjectAnalysis() {
    const a = state.projectAnalysis;
    if (!a) {
      els.projectResult.hidden = true;
      els.projectResult.innerHTML = '';
      els.projectBadge.textContent = '未分析';
      return;
    }
    const p = a.project || {};
    const reqs = a.requirements || [];
    const tools = a.toolIds || [];
    const dlTools = tools.filter((id) => state.downloadSpecs[id]);
    const stackChips = (p.stack || []).map((s) => `<span class="stack-chip">${esc(s)}</span>`).join('');
    const fwChips = (p.frameworks || []).map((s) => `<span class="stack-chip stack-chip-soft">${esc(s)}</span>`).join('');
    const rows = reqs.map((r) => {
      let status = '<span class="status-badge warn">手动安装</span>';
      if (r.supported) {
        const res = state.results.get(r.toolId);
        if (!res) status = '<span class="status-badge pending">未检查</span>';
        else {
          const cls = res.level === 'OK' ? 'ok' : res.level === 'FAIL' ? 'fail' : 'warn';
          status = `<span class="status-badge ${cls}">${esc(res.level)}</span>`;
        }
      }
      const tags = `${r.required ? '<span class="req-tag req-tag-required">必需</span>' : '<span class="req-tag">可选</span>'}${r.supported ? '' : '<span class="req-tag req-tag-extra">本工具不支持自动安装</span>'}`;
      return `<li class="req-row">
        <div class="req-main">
          <div class="req-name-line"><strong>${esc(r.name)}</strong>${r.version ? `<span class="tool-req">${esc(r.version)}</span>` : ''}${tags}</div>
          <div class="req-reason">${esc(r.reason || '')}${r.hint ? ` · ${esc(r.hint)}` : ''}</div>
        </div>
        <div class="req-status">${status}</div>
      </li>`;
    }).join('');
    const warnings = (a.warnings || []).map((w) => `<div class="project-warn">${esc(w)}</div>`).join('');
    const summary = a.summary || { total: reqs.length, required: 0, supported: 0 };
    els.projectBadge.textContent = `${summary.total} 项环境需求`;
    els.projectResult.hidden = false;
    els.projectResult.innerHTML = `
      <div class="project-summary">
        <div class="project-id"><strong>${esc(p.name || p.path || '')}</strong><span class="project-path">${esc(p.path || '')}</span></div>
        <div class="stack-chips">${stackChips}${fwChips}</div>
        <div class="project-count">共识别 ${summary.total} 项环境需求（必需 ${summary.required || 0} 项，其中本工具可直接处理 ${summary.supported || 0} 项）</div>
      </div>
      ${rows ? `<ul class="req-list">${rows}</ul>` : ''}
      ${warnings}
      <div class="project-actions">
        <button type="button" class="btn btn-outline btn-sm" data-proj-action="select" ${tools.length ? '' : 'disabled'}>勾选所需工具</button>
        <button type="button" class="btn btn-primary btn-sm" data-proj-action="check" ${tools.length ? '' : 'disabled'}>勾选并检查所需环境</button>
        <button type="button" class="btn btn-outline btn-sm" data-proj-action="download" ${dlTools.length ? '' : 'disabled'}>下载所需安装包</button>
        <span class="project-files">依据文件：${esc((p.files || []).join('、') || '无')}</span>
      </div>`;
  }

  async function analyzeProjectFlow() {
    const path = els.projectPath.value.trim();
    if (!path) {
      toast('请输入或选择项目目录', 'warn');
      els.projectPath.focus();
      return;
    }
    els.btnAnalyze.disabled = true;
    const oldText = els.btnAnalyze.textContent;
    els.btnAnalyze.textContent = '分析中…';
    try {
      const data = await api('analyze', { path });
      state.projectAnalysis = data;
      state.projectMinVersions = data.minVersions || {};
      try { localStorage.setItem(LS_PROJECT, path); } catch { /* ignore */ }
      renderProjectAnalysis();
      updateNav();
      const cnt = data.requirements?.length || 0;
      toast(`分析完成：识别到 ${cnt} 项环境需求（${data.project?.name || path}）`, cnt ? 'ok' : 'warn');
      appendLog(`================ 项目分析：${data.project?.name || path} ================`, 'sys');
      appendLog(`技术栈：${(data.project?.stack || []).join(' / ') || '未识别'}${(data.project?.frameworks || []).length ? `；框架：${data.project.frameworks.join('、')}` : ''}`, 'out');
      appendLog(`依据文件：${(data.project?.files || []).join('、') || '无'}`, 'out');
      if (!cnt) appendLog('未识别到环境需求；请确认选择的是项目根目录。', 'warn');
      for (const r of data.requirements || []) {
        appendLog(`[${r.required ? '必需' : '可选'}] ${r.name}${r.version ? ' ' + r.version : ''} — ${r.reason}${r.supported ? '' : '（本工具暂不支持自动安装）'}`, r.supported ? 'out' : 'warn');
      }
      for (const w of data.warnings || []) appendLog(`提示：${w}`, 'warn');
    } catch (err) {
      appendLog(`分析失败: ${err.message}`, 'err');
      toast(`分析失败：${err.message}`, 'err');
    } finally {
      els.btnAnalyze.disabled = false;
      els.btnAnalyze.textContent = oldText;
    }
  }

  async function pickProjectDir() {
    els.btnPickProject.disabled = true;
    const oldText = els.btnPickProject.textContent;
    els.btnPickProject.textContent = '选择中…';
    try {
      const r = await api('pick-folder', { mode: 'project' });
      if (r.ok && r.path) {
        els.projectPath.value = r.path;
        els.projectPath.focus();
      }
    } catch (err) {
      toast(err.message || '无法打开目录选择框，请手动输入路径', 'warn');
    } finally {
      els.btnPickProject.disabled = false;
      els.btnPickProject.textContent = oldText;
    }
  }

  // ---------- downloads view ----------
  function formatBytes(n) {
    if (!n) return '—';
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${n} B`;
  }

  function dlIds() {
    return state.tools.filter((t) => state.downloadSpecs[t.id]).map((t) => t.id);
  }

  function renderDownloads() {
    const ids = dlIds();
    if (!ids.length) {
      els.dlTable.innerHTML = '<div class="loading">当前平台没有预置的离线安装包清单（Linux 请直接使用系统包管理器安装）。</div>';
      els.dlCountBadge.textContent = '0 个安装包';
      updateDownloadsBar();
      return;
    }
    const rows = ids.map((id) => {
      const spec = state.downloadSpecs[id];
      const tool = state.tools.find((t) => t.id === id);
      const name = tool?.name || id;
      const checked = state.dlSelected.has(id);
      const r = state.results.get(id);
      let localTag;
      if (!r) {
        localTag = '<span class="status-badge pending" title="正在检查本地工具">检测中…</span>';
      } else if (r.level === 'OK') {
        localTag = `<span class="status-badge ok" title="${esc(r.detail || '本地已安装')}">本地已安装</span>`;
      } else {
        localTag = `<span class="status-badge fail" title="${esc(r.detail || '本地未安装')}">本地未安装</span>`;
      }
      const f = state.downloadFiles[id];
      const filePath = state.dlFilesDir ? `${state.dlFilesDir}\\${spec.file || ''}` : (spec.file || '');
      let fileTag;
      if (!state.dlFilesDir) {
        fileTag = '<span class="status-badge pending" title="正在检测保存目录">文件检测中…</span>';
      } else if (f?.exists) {
        fileTag = `<span class="status-badge ok" title="已下载：${esc(filePath)}">本地已下载</span>`;
      } else if (f?.actualSize > 0) {
        fileTag = `<span class="status-badge warn" title="文件大小与预期不一致：${esc(filePath)}">文件不完整</span>`;
      } else {
        fileTag = `<span class="status-badge fail" title="未下载到：${esc(filePath)}">本地未下载</span>`;
      }
      return `<div class="dl-row${checked ? ' checked' : ''}" data-dl-id="${esc(id)}">
        <input type="checkbox" class="dl-check" ${checked ? 'checked' : ''} aria-label="选择 ${esc(name)} 安装包">
        <div class="tool-main">
          <div class="dl-name-line"><strong>${esc(name)}</strong>${tool?.req ? `<span class="tool-req">${esc(tool.req)}</span>` : ''}</div>
          <div class="dl-file">${esc(spec.file || '')}</div>
        </div>
        <span class="dl-size">${esc(formatBytes(spec.size))}</span>
        <span class="dl-tags">${localTag}${fileTag}<span class="status-badge pending dl-badge">离线安装包</span></span>
        <button type="button" class="btn btn-outline btn-sm" data-dl-one="${esc(id)}">下载</button>
        <div class="dl-url" title="${esc(spec.url || '')}">${esc(spec.url || '')}</div>
      </div>`;
    }).join('');
    els.dlTable.innerHTML = rows;
    els.dlCountBadge.textContent = `${ids.length} 个可下载安装包 · 已选 ${state.dlSelected.size}`;
    updateDownloadsBar();
    updateButtons();
  }

  async function ensureDownloadStatuses() {
    const ids = dlIds().filter((id) => !state.results.has(id));
    if (ids.length === 0) return;
    if (state.checking || jobRunning()) return;
    await runCheck(ids, { title: '检查本地工具（离线安装包）', silentToast: true });
    if (state.view === 'downloads') renderDownloads();
  }

  let dlFilesSeq = 0;
  async function refreshDownloadFiles() {
    if (!dlIds().length) return;
    const dir = state.downloadDir || state.defaultDownloadDir || '';
    const seq = ++dlFilesSeq;
    state.dlFilesLoading = true;
    state.dlFilesDir = '';
    if (state.view === 'downloads') renderDownloads();
    try {
      const data = await api('download-files', { dir });
      if (seq !== dlFilesSeq) return;
      state.downloadFiles = data.files || {};
      state.dlFilesDir = data.dir || dir;
    } catch (err) {
      if (seq !== dlFilesSeq) return;
      state.downloadFiles = {};
      state.dlFilesDir = '';
      console.warn('download files status error', err);
    } finally {
      if (seq === dlFilesSeq) {
        state.dlFilesLoading = false;
        if (state.view === 'downloads') renderDownloads();
      }
    }
  }

  function updateDownloadsBar() {
    els.dlCurrentDir.textContent = state.downloadDir || state.defaultDownloadDir || 'downloads';
    els.dlCurrentDir.title = state.downloadDir || state.defaultDownloadDir || 'downloads';
    const specCount = Object.keys(state.downloadSpecs).length;
    if (specCount && els.dlCountBadge.textContent.includes('可下载')) {
      els.dlCountBadge.textContent = `${specCount} 个可下载安装包 · 已选 ${state.dlSelected.size}`;
    }
  }

  async function pickSaveDirFlow() {
    els.btnSetSaveDir.disabled = true;
    const oldText = els.btnSetSaveDir.textContent;
    els.btnSetSaveDir.textContent = '选择中…';
    try {
      const r = await api('pick-folder', { mode: 'download' });
      if (r.ok && r.path) {
        state.downloadDir = r.path;
        try { localStorage.setItem(LS_DL_DIR, r.path); } catch { /* ignore */ }
        updateDownloadsBar();
        updateDownloadButtonTitles();
        void refreshDownloadFiles();
        toast(`离线安装包保存目录已设为：${r.path}`, 'ok');
      } else if (r.message) {
        toast(r.message, 'warn');
      }
    } catch (err) {
      toast(err.message || '无法打开目录选择框，请手动输入路径', 'warn');
    } finally {
      els.btnSetSaveDir.disabled = false;
      els.btnSetSaveDir.textContent = oldText;
    }
  }

  function selectedDlIds() {
    return dlIds().filter((id) => state.dlSelected.has(id));
  }

  async function downloadMissingFlow() {
    if (jobRunning() || state.checking) return;
    toast('正在检查全部工具以确定缺失项…');
    const missing = await ensureAllChecked();
    if (missing.length === 0) {
      toast('所有工具均已就绪，无需下载安装包', 'ok');
      return;
    }
    const downloadable = missing.filter((id) => state.downloadSpecs[id]);
    if (downloadable.length === 0) {
      toast('缺失项没有可下载的独立安装包', 'warn');
      return;
    }
    await confirmDownloadSelection(downloadable, '下载缺失安装包');
  }

  async function dlSelectedFlow() {
    if (jobRunning() || state.checking) return;
    const ids = selectedDlIds();
    if (ids.length === 0) { toast('请先勾选要下载的安装包', 'warn'); return; }
    await confirmDownloadSelection(ids, '下载选中安装包');
  }

  // ---------- log ----------
  function appendLog(text, cls = '') {
    if (els.logBody.querySelector('#log-empty')) els.logBody.innerHTML = '';
    const line = document.createElement('span');
    line.className = 'log-line' + (cls ? ' ' + cls : '');
    line.textContent = text;
    els.logBody.appendChild(line);
    state.logCount++;
    if (state.logCount > 1800) {
      const first = els.logBody.firstElementChild;
      if (first) first.remove();
      state.logCount--;
    }
    els.logBody.scrollTop = els.logBody.scrollHeight;
    if (state.view !== 'logs') {
      state.logUnread = true;
      updateNav();
    }
  }

  function clearLog() {
    els.logBody.innerHTML = '<div class="log-empty" id="log-empty">日志已清空。<br>点击「一键检查全部」重新开始体检。</div>';
    state.logCount = 0;
    state.logUnread = false;
    updateNav();
  }

  function appendCheckResults(results, summary, title = '检查结果') {
    appendLog(`================ ${title} · ${new Date().toLocaleTimeString()} ================`, 'sys');
    for (const r of results) {
      const cls = r.level === 'OK' ? 'check-ok' : r.level === 'FAIL' ? 'check-fail' : 'check-warn';
      appendLog(`[${r.level}] ${r.name}: ${r.detail}`, cls);
    }
    if (summary) {
      appendLog(`================ 汇总：PASS=${summary.ok} WARN=${summary.warn} FAIL=${summary.fail} ================`, summary.fail > 0 ? 'check-fail' : 'sys');
    }
  }

  // ---------- check ----------
  async function runCheck(ids, opts = {}) {
    if (state.checking || jobRunning()) return;
    if (!ids || ids.length === 0) {
      toast('请先勾选工具', 'warn');
      return;
    }
    state.checking = true;
    updateButtons();
    const title = opts.title || (ids.length === state.tools.length ? '一键检查全部' : `检查选中（${ids.length} 项）`);
    els.logSub.textContent = `正在检查 ${ids.length} 项工具…`;
    try {
      const data = await api('check', { ids, requirements: state.projectMinVersions || {} });
      for (const r of data.results || []) state.results.set(r.id, r);
      renderTools();
      updateSummary();
      if (state.view === 'downloads') renderDownloads();
      appendCheckResults(data.results || [], data.summary, title);
      els.logSub.textContent = `最近检查：PASS=${data.summary?.ok ?? 0} WARN=${data.summary?.warn ?? 0} FAIL=${data.summary?.fail ?? 0}`;
      if (!opts.silentToast) {
        const s = data.summary || {};
        const kind = s.fail > 0 ? 'err' : s.warn > 0 ? 'warn' : 'ok';
        toast(`检查完成：正常 ${s.ok ?? 0}，警告 ${s.warn ?? 0}，失败 ${s.fail ?? 0}`, kind);
      }
    } catch (err) {
      appendLog(`检查失败: ${err.message}`, 'err');
      toast(`检查失败：${err.message}`, 'err');
    } finally {
      state.checking = false;
      updateButtons();
    }
  }

  async function ensureAllChecked() {
    const missingResults = state.tools.some((t) => !state.results.has(t.id));
    if (missingResults) {
      await runCheck(state.tools.map((t) => t.id), { title: '检查全部（自动）', silentToast: true });
    }
    return state.tools.filter((t) => {
      const r = state.results.get(t.id);
      return !r || !r.ok;
    }).map((t) => t.id);
  }

  // ---------- confirm modal ----------
  function showConfirm({ title, desc, ids, note, okText = '确认安装', dirPicker = null }, onOk) {
    els.confirmTitle.textContent = title || '确认';
    els.confirmDesc.textContent = desc || '';
    els.confirmList.innerHTML = ids.map((id) => {
      const t = state.tools.find((x) => x.id === id);
      if (!t) return '';
      const spec = state.downloadSpecs[id];
      return `<li><span><strong>${esc(t.name)}</strong>${t.required ? ' <span class="m-cat">必需</span>' : ''}${spec ? ` <span class="m-cat">${esc(spec.file || '')}</span>` : ''}</span><span class="m-cat">${esc(t.category)}</span></li>`;
    }).join('');
    els.confirmNote.textContent = note || '';
    els.confirmOk.textContent = okText;
    if (dirPicker) {
      els.confirmDirRow.hidden = false;
      els.confirmDirInput.value = dirPicker.current || dirPicker.defaultDir || '';
      els.dirHint.textContent = `安装包将保存到该目录（不存在会自动创建）。Windows 可点「选择目录…」弹出系统文件夹选择框；也可手动输入绝对路径或工具目录下的相对路径。默认目录：${dirPicker.defaultDir || 'downloads'}`;
    } else {
      els.confirmDirRow.hidden = true;
      els.confirmDirInput.value = '';
    }
    state.confirmAction = onOk;
    els.confirmModal.hidden = false;
    els.confirmOk.focus();
  }

  function hideConfirm() {
    els.confirmModal.hidden = true;
    els.confirmDirRow.hidden = true;
    state.confirmAction = null;
  }

  // ---------- install / job ----------
  function updateJobBanner() {
    if (!jobRunning()) {
      els.jobBanner.hidden = true;
      return;
    }
    const total = state.job.ids?.length || 0;
    const idx = Math.min((state.job.currentIndex || 0) + 1, total);
    const cur = state.job.currentId || '';
    const def = state.tools.find((t) => t.id === cur);
    const isDl = state.job.type === 'download';
    els.jobBanner.hidden = false;
    els.jobTitle.textContent = `${isDl ? '正在下载' : '正在安装'} ${idx}/${total}${def ? ' · ' + def.name : cur ? ' · ' + cur : ''}`;
    els.jobDetail.textContent = isDl
      ? `下载目录：${state.job.dir || state.downloadDir}；下载大文件可能需要数分钟，可点击「取消任务」中止`
      : '请勿关闭本页面；安装过程可能需要数分钟，可点击「取消任务」中止当前任务';
  }

  function stopJobPolling() {
    if (state.jobPollTimer) {
      clearInterval(state.jobPollTimer);
      state.jobPollTimer = null;
    }
  }

  function appendJobLines(job) {
    const lines = Array.isArray(job.lines) ? job.lines : [];
    for (const l of lines) {
      const cls = l.k === 'cmd' ? 'cmd' : l.k === 'err' ? 'err' : l.k === 'ok' ? 'ok' : l.k === 'warn' ? 'warn' : l.k === 'sys' ? 'sys' : '';
      appendLog(l.t, cls);
    }
  }

  async function pollJob() {
    if (!state.job?.id) return;
    try {
      const since = state.job.cursor ?? 0;
      const data = await api('job', { id: state.job.id, since });
      const job = data.job;
      if (!job) {
        stopJobPolling();
        updateButtons();
        return;
      }
      appendJobLines(job);
      const prevStatus = state.job.status;
      state.job = { ...state.job, ...job };
      updateJobBanner();
      updateJobSummary();
      updateNav();
      if (job.status !== 'running') {
        stopJobPolling();
        updateJobBanner();
        updateButtons();
        if (prevStatus === 'running' || prevStatus === 'unknown') {
          if (job.type === 'download') await finishDownloadFlow(job);
          else await finishInstallFlow(job);
        }
      }
    } catch (err) {
      console.warn('job poll error', err);
    }
  }

  async function finishInstallFlow(job) {
    const ids = job.ids || [];
    const results = job.results || [];
    const okCount = results.filter((r) => r.ok).length;
    const failCount = results.filter((r) => !r.ok && !r.cancelled).length;
    if (job.status === 'cancelled') {
      toast('安装任务已取消', 'warn');
      appendLog('================ 安装已取消 ================', 'warn');
    } else if (failCount === 0) {
      toast(`安装完成：${okCount} 项全部成功`, 'ok');
    } else {
      toast(`安装完成：成功 ${okCount}，失败 ${failCount}`, 'err');
    }
    if (ids.length > 0) {
      await runCheck(ids, { title: '安装后复查', silentToast: true });
    }
  }

  async function finishDownloadFlow(job) {
    const results = job.results || [];
    const okCount = results.filter((r) => r.ok).length;
    const failCount = results.filter((r) => !r.ok && !r.cancelled).length;
    const dir = job.dir || state.downloadDir;
    if (job.status === 'cancelled') {
      toast('下载任务已取消', 'warn');
    } else if (failCount === 0) {
      toast(`下载完成：${okCount} 个安装包已保存到 ${dir}`, 'ok');
    } else {
      toast(`下载完成：成功 ${okCount}，失败 ${failCount}（可查看日志后重试）`, 'err');
    }
    void refreshDownloadFiles();
  }

  async function startJob(kind, ids, dirOverride = '') {
    if (jobRunning()) { toast('已有任务正在执行', 'warn'); return; }
    if (!ids || ids.length === 0) { toast(kind === 'download' ? '请先勾选要下载安装包的工具' : '请先勾选要安装的工具', 'warn'); return; }
    setView('logs');
    appendLog(`================ 提交${kind === 'download' ? '下载安装包' : '安装'}任务：${ids.join(', ')} ================`, 'sys');
    try {
      const targetDir = String(dirOverride || state.downloadDir || state.defaultDownloadDir || '').trim();
      const payload = kind === 'download' ? { ids, dir: targetDir } : { ids };
      const data = await api(kind === 'download' ? 'download' : 'install', payload);
      stopJobPolling();
      state.job = { ...data.job, cursor: 0 };
      appendJobLines(data.job);
      state.job.cursor = data.job.cursor ?? data.job.totalLines ?? 0;
      updateJobBanner();
      updateJobSummary();
      updateButtons();
      state.jobPollTimer = setInterval(pollJob, 500);
    } catch (err) {
      if (err.code === 'BUSY' && err.data?.job) {
        state.job = { ...err.data.job, cursor: 0 };
        appendJobLines(err.data.job);
        state.job.cursor = err.data.job.cursor ?? 0;
        startJobPollingIfNeeded();
        updateButtons();
      }
      appendLog(`提交${kind === 'download' ? '下载' : '安装'}任务失败: ${err.message}`, 'err');
      toast(`任务失败：${err.message}`, 'err');
    }
  }

  async function startInstall(ids) { return startJob('install', ids); }

  function startJobPollingIfNeeded() {
    stopJobPolling();
    if (jobRunning()) {
      state.jobPollTimer = setInterval(pollJob, 500);
      pollJob();
    }
  }

  // ---------- actions ----------
  function selectedIds() {
    return state.tools.filter((t) => state.selected.has(t.id)).map((t) => t.id);
  }

  async function confirmInstallSelection(ids, triggerLabel) {
    if (ids.length === 0) { toast('没有可安装的工具', 'warn'); return; }
    const notes = [];
    if (ids.includes('postgres')) notes.push('PostgreSQL 无人值守安装会把 postgres 超级用户密码设为 EnvKitPg_2026（端口 5432），安装后请及时修改。');
    if (ids.includes('docker')) notes.push('Docker Desktop 体积较大且需要 WSL2，安装后可能需要重启系统。');
    if (ids.includes('playwright')) notes.push('playwright 将全局安装 npm 包并下载 Chromium（约 300MB+），耗时可能较长。');
    if (ids.includes('nmap')) notes.push('nmap 安装包下载自 nmap.org，网络受限时可能失败或超时。');
    notes.push('安装需要管理员权限 / 免密 sudo；安装过程中请保持本页面打开。');
    showConfirm({
      title: `${triggerLabel} · 确认安装 ${ids.length} 项`,
      desc: '以下工具将通过系统包管理器静默安装（Windows: winget；Linux: apt/dnf）：',
      ids,
      note: notes.join(' '),
      okText: `确认安装（${ids.length}）`,
    }, () => startInstall(ids));
  }

  async function installMissingFlow() {
    if (jobRunning() || state.checking) return;
    toast('正在检查全部工具以确定缺失项…');
    const missing = await ensureAllChecked();
    if (missing.length === 0) {
      toast('所有工具均已就绪，无需安装', 'ok');
      appendLog('所有工具检查通过，没有缺失项。', 'ok');
      return;
    }
    for (const id of state.tools.map((t) => t.id)) {
      if (!missing.includes(id)) state.selected.delete(id);
    }
    for (const id of missing) state.selected.add(id);
    renderTools();
    await confirmInstallSelection(missing, '一键安装缺失');
  }

  async function installSelectedFlow() {
    const ids = selectedIds();
    if (ids.length === 0) { toast('请先勾选要安装的工具', 'warn'); return; }
    await confirmInstallSelection(ids, '安装选中');
  }

  async function confirmDownloadSelection(ids, triggerLabel) {
    const downloadable = ids.filter((id) => state.downloadSpecs[id]);
    const skipped = ids.filter((id) => !state.downloadSpecs[id]);
    if (downloadable.length === 0) {
      toast('所选工具没有独立离线安装包（如 curl 系统内置、playwright 由 npm 安装）', 'warn');
      return;
    }
    if (skipped.length) {
      const names = skipped.map((id) => state.tools.find((t) => t.id === id)?.name || id).join('、');
      toast(`以下工具没有独立安装包，已跳过：${names}`, 'warn');
    }
    const totalSize = downloadable.reduce((sum, id) => sum + (state.downloadSpecs[id]?.size || 0), 0);
    const currentDir = state.downloadDir || state.defaultDownloadDir || '';
    showConfirm({
      title: `${triggerLabel} · 确认下载 ${downloadable.length} 项`,
      desc: '以下离线安装包可保存到你选择的目录，可直接拷贝到新机器离线安装：',
      ids: downloadable,
      note: `预计总大小 ${formatBytes(totalSize)}；下载支持取消与断点清理（失败会删除未完成的 .part 文件）。`,
      okText: `开始下载（${downloadable.length}）`,
      dirPicker: { current: currentDir, defaultDir: state.defaultDownloadDir || '' },
    }, (chosenDir) => {
      const dir = String(chosenDir || '').trim();
      state.downloadDir = dir;
      try { localStorage.setItem(LS_DL_DIR, dir); } catch { /* ignore */ }
      updateDownloadButtonTitles();
      updateDownloadsBar();
      void refreshDownloadFiles();
      startJob('download', downloadable, dir);
    });
  }

  function updateDownloadButtonTitles() {
    const dir = state.downloadDir || state.defaultDownloadDir || '';
    if (dir) {
      els.btnDownloadSelected.title = `下载安装包到：${dir}`;
      els.btnDownloadMissing.title = `下载安装包到：${dir}`;
    }
  }

  async function downloadSelectedFlow() {
    if (jobRunning() || state.checking) return;
    const ids = selectedIds();
    if (ids.length === 0) { toast('请先勾选要下载安装包的工具', 'warn'); return; }
    await confirmDownloadSelection(ids, '下载选中安装包');
  }

  async function selectMissingFlow() {
    if (state.checking || jobRunning()) return;
    if (!state.results.size) {
      await runCheck(state.tools.map((t) => t.id), { title: '检查全部（自动）', silentToast: true });
    }
    const missing = state.tools.filter((t) => {
      const r = state.results.get(t.id);
      return !r || !r.ok;
    }).map((t) => t.id);
    state.selected = new Set(missing);
    renderTools();
    if (missing.length === 0) toast('所有工具均已通过检查', 'ok');
    else toast(`已勾选 ${missing.length} 个未安装 / 异常项`, 'warn');
  }

  async function cancelJobFlow() {
    if (!state.job?.id) return;
    els.btnCancelJob.disabled = true;
    try {
      appendLog('正在请求取消任务…', 'warn');
      await api('job/cancel', { id: state.job.id });
    } catch (err) {
      toast(`取消失败：${err.message}`, 'err');
      els.btnCancelJob.disabled = false;
    }
  }

  async function copyLog() {
    const text = els.logBody.innerText;
    if (!text.trim()) { toast('日志为空', 'warn'); return; }
    try {
      await navigator.clipboard.writeText(text);
      toast('日志已复制到剪贴板', 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('日志已复制到剪贴板', 'ok'); } catch { toast('复制失败，请手动选择日志', 'err'); }
      ta.remove();
    }
  }

  // ---------- events: navigation ----------
  $$('.nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });
  els.menuBtn.addEventListener('click', () => {
    const open = !els.sidebar.classList.contains('open');
    els.sidebar.classList.toggle('open', open);
    els.backdrop.classList.toggle('open', open);
  });
  els.backdrop.addEventListener('click', closeSidebar);

  // ---------- events: tools ----------
  els.toolGroups.addEventListener('change', (e) => {
    const input = e.target.closest('input[type="checkbox"]');
    if (!input) return;
    const row = input.closest('.tool-row');
    const id = row?.dataset.id;
    if (!id) return;
    if (input.checked) state.selected.add(id); else state.selected.delete(id);
    row.classList.toggle('checked', input.checked);
    updateSelectedCount();
  });

  els.btnSelectAll.addEventListener('click', () => {
    state.selected = new Set(state.tools.map((t) => t.id));
    renderTools();
  });
  els.btnClear.addEventListener('click', () => {
    state.selected.clear();
    renderTools();
  });
  els.btnSelectMissing.addEventListener('click', selectMissingFlow);
  els.btnCheckAll.addEventListener('click', () => runCheck(state.tools.map((t) => t.id), { title: '一键检查全部' }));
  els.btnCheckSelected.addEventListener('click', () => {
    const ids = selectedIds();
    if (ids.length === 0) { toast('请先勾选要检查的工具', 'warn'); return; }
    runCheck(ids, { title: `检查选中（${ids.length} 项）` });
  });
  els.btnInstallSelected.addEventListener('click', installSelectedFlow);
  els.btnInstallMissing.addEventListener('click', installMissingFlow);
  els.btnDownloadSelected.addEventListener('click', downloadSelectedFlow);
  els.btnDownloadMissing.addEventListener('click', downloadMissingFlow);

  // ---------- events: project ----------
  els.btnAnalyze.addEventListener('click', analyzeProjectFlow);
  els.btnPickProject.addEventListener('click', pickProjectDir);
  els.projectPath.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); analyzeProjectFlow(); }
  });
  els.projectResult.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-proj-action]');
    if (!btn || btn.disabled) return;
    const a = state.projectAnalysis;
    if (!a) return;
    const tools = a.toolIds || [];
    const action = btn.dataset.projAction;
    if (action === 'select') {
      state.selected = new Set(tools);
      renderTools();
      renderProjectAnalysis();
      toast(`已勾选 ${tools.length} 项所需工具`, 'ok');
    } else if (action === 'check') {
      state.selected = new Set(tools);
      renderTools();
      await runCheck(tools, { title: '检查项目所需环境' });
      renderProjectAnalysis();
    } else if (action === 'download') {
      const dl = tools.filter((id) => state.downloadSpecs[id]);
      await confirmDownloadSelection(dl, '下载项目所需安装包');
    }
  });

  // ---------- events: downloads ----------
  els.dlTable.addEventListener('change', (e) => {
    const input = e.target.closest('.dl-check');
    if (!input) return;
    const row = input.closest('.dl-row');
    const id = row?.dataset.dlId;
    if (!id) return;
    if (input.checked) state.dlSelected.add(id); else state.dlSelected.delete(id);
    row.classList.toggle('checked', input.checked);
    updateDownloadsBar();
  });
  els.dlTable.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-dl-one]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.dlOne;
    if (!id) return;
    await confirmDownloadSelection([id], '下载安装包');
  });
  els.btnDlSelectAll.addEventListener('click', () => {
    state.dlSelected = new Set(dlIds());
    renderDownloads();
  });
  els.btnDlClear.addEventListener('click', () => {
    state.dlSelected.clear();
    renderDownloads();
  });
  els.btnDlSelected.addEventListener('click', dlSelectedFlow);
  els.btnDlMissing.addEventListener('click', downloadMissingFlow);
  els.btnSetSaveDir.addEventListener('click', pickSaveDirFlow);
  els.btnResetSaveDir.addEventListener('click', () => {
    state.downloadDir = state.defaultDownloadDir || 'downloads';
    try { localStorage.removeItem(LS_DL_DIR); } catch { /* ignore */ }
    updateDownloadsBar();
    updateDownloadButtonTitles();
    void refreshDownloadFiles();
    toast(`已恢复默认保存目录：${state.downloadDir}`, 'ok');
  });

  // ---------- events: log / modal ----------
  els.btnCancelJob.addEventListener('click', cancelJobFlow);
  els.btnClearLog.addEventListener('click', clearLog);
  els.btnCopyLog.addEventListener('click', copyLog);
  els.confirmCancel.addEventListener('click', hideConfirm);
  els.confirmModal.addEventListener('click', (e) => { if (e.target === els.confirmModal) hideConfirm(); });
  els.confirmOk.addEventListener('click', () => {
    const fn = state.confirmAction;
    const dirPicking = !els.confirmDirRow.hidden;
    const chosenDir = dirPicking ? els.confirmDirInput.value.trim() : '';
    if (dirPicking && !chosenDir) {
      toast('请填写或选择下载目录', 'warn');
      els.confirmDirInput.focus();
      return;
    }
    hideConfirm();
    if (typeof fn === 'function') fn(chosenDir);
  });
  els.btnPickDir.addEventListener('click', async () => {
    els.btnPickDir.disabled = true;
    const oldText = els.btnPickDir.textContent;
    els.btnPickDir.textContent = '选择中…';
    try {
      const r = await api('pick-folder', { mode: 'download' });
      if (r.ok && r.path) {
        els.confirmDirInput.value = r.path;
        els.confirmDirInput.focus();
      } else if (r.message) {
        toast(r.message, 'warn');
      }
    } catch (err) {
      toast(err.message || '无法打开目录选择框，请手动输入路径', 'warn');
    } finally {
      els.btnPickDir.disabled = false;
      els.btnPickDir.textContent = oldText;
    }
  });
  els.btnDirDefault.addEventListener('click', () => {
    if (state.defaultDownloadDir) {
      els.confirmDirInput.value = state.defaultDownloadDir;
      els.confirmDirInput.focus();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.confirmModal.hidden) hideConfirm();
      else closeSidebar();
    }
  });
  window.addEventListener('hashchange', () => {
    const name = location.hash.replace('#', '');
    if (VIEWS[name] && name !== state.view) setView(name, { updateHash: false });
  });

  // ---------- boot ----------
  async function boot() {
    try {
      const data = await api('state');
      state.platform = data.platform;
      state.dryRun = Boolean(data.dryRun);
      state.tools = data.tools || [];
      state.downloadSpecs = data.downloadSpecs || {};
      state.defaultDownloadDir = data.defaultDownloadDir || data.downloadDir || '';
      let savedDir = '';
      try { savedDir = localStorage.getItem(LS_DL_DIR) || ''; } catch { /* ignore */ }
      state.downloadDir = savedDir || state.defaultDownloadDir || data.downloadDir || 'downloads';
      updateDownloadButtonTitles();
      try {
        const savedProject = localStorage.getItem(LS_PROJECT) || '';
        if (savedProject) els.projectPath.value = savedProject;
      } catch { /* ignore */ }
      renderProjectAnalysis();
      renderDownloads();
      els.platform.textContent = `${data.platform}/${data.arch}`;
      els.node.textContent = `Node ${data.node}`;
      els.footerNote.textContent = data.platform === 'win32'
        ? '平台：Windows · 安装使用 winget（强制 --source winget）'
        : '平台：Linux · 安装自动适配 apt / dnf / yum';
      if (els.metaDry) els.metaDry.hidden = !state.dryRun;
      if (data.dryRun) toast('当前为 dry-run 模拟安装模式', 'warn');
      renderTools();
      updateSummary();
      updateButtons();
      const initialView = location.hash.replace('#', '');
      if (VIEWS[initialView]) setView(initialView, { updateHash: false });
      else setView('overview', { updateHash: false });

      if (data.activeJob) {
        state.job = { ...data.activeJob, cursor: data.activeJob.cursor ?? 0 };
        appendJobLines(data.activeJob);
        updateJobBanner();
        updateJobSummary();
        updateButtons();
        if (jobRunning()) setView('logs');
        startJobPollingIfNeeded();
      }
    } catch (err) {
      els.toolGroups.innerHTML = `<div class="loading">加载失败：${esc(err.message)}</div>`;
      toast(`初始化失败：${err.message}`, 'err');
    }
  }

  boot();
})();
