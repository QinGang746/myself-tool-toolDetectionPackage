// EnvKit 主题配色配置读写（config/themes.json）
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const THEME_IDS = ['azure', 'celery', 'skyblue'];

export const THEME_EDITABLE_VARS = [
  '--brand-mark-1', '--brand-mark-2', '--nav-active-bg', '--nav-active-text',
  '--sidebar-bg-1', '--sidebar-bg-3', '--theme-switcher-bg', '--side-foot-bg',
  '--bg', '--surface', '--surface-2', '--topbar-bg', '--meta-pill-bg',
  '--brand', '--brand-strong', '--brand-soft',
  '--strong-btn', '--strong-btn-hover', '--selected-bg',
  '--ink', '--ink-2', '--muted',
];

export const DEFAULT_THEMES = {
  azure: {
    '--brand-mark-1': '#2D7EC4', '--brand-mark-2': '#1E6398',
    '--nav-active-bg': '#FFFFFF', '--nav-active-text': '#245B8C',
    '--sidebar-bg-1': '#EEF6FD', '--sidebar-bg-3': '#EEF4F9',
    '--theme-switcher-bg': '#E9F2FA', '--side-foot-bg': '#EAF1F7',
    '--bg': '#F3F7FB', '--surface': '#FFFFFF', '--surface-2': '#F8FBFE', '--topbar-bg': '#F3F7FB', '--meta-pill-bg': '#FFFFFF',
    '--brand': '#2F72AD', '--brand-strong': '#245B8C', '--brand-soft': '#EDF5FC',
    '--strong-btn': '#213A4D', '--strong-btn-hover': '#162B3B', '--selected-bg': '#F2F9FF',
    '--ink': '#223240', '--ink-2': '#455A6A', '--muted': '#6A7D8C',
  },
  celery: {
    '--brand-mark-1': '#558B2F', '--brand-mark-2': '#3D6B1F',
    '--nav-active-bg': '#FFFEF9', '--nav-active-text': '#355C1B',
    '--sidebar-bg-1': '#EDF2E2', '--sidebar-bg-3': '#E6EED9',
    '--theme-switcher-bg': '#E3ECD6', '--side-foot-bg': '#E3ECD6',
    '--bg': '#F0EDE0', '--surface': '#FFFEF9', '--surface-2': '#FAFBF4', '--topbar-bg': '#F0EDE0', '--meta-pill-bg': '#FFFEF9',
    '--brand': '#437423', '--brand-strong': '#355C1B', '--brand-soft': '#EAF2DF',
    '--strong-btn': '#3A4D30', '--strong-btn-hover': '#2C3B24', '--selected-bg': '#F2F7E8',
    '--ink': '#35462D', '--ink-2': '#4B5F42', '--muted': '#5F6C54',
  },
  skyblue: {
    '--brand-mark-1': '#1387C0', '--brand-mark-2': '#0B5F88',
    '--nav-active-bg': '#FFFEF9', '--nav-active-text': '#0A577C',
    '--sidebar-bg-1': '#E9F3F7', '--sidebar-bg-3': '#E4F0F5',
    '--theme-switcher-bg': '#FAEDD1', '--side-foot-bg': '#FAEDD1',
    '--bg': '#F3F8FA', '--surface': '#FFFEF9', '--surface-2': '#F8FBFC', '--topbar-bg': '#F3F8FA', '--meta-pill-bg': '#FFFEF9',
    '--brand': '#0E6E9B', '--brand-strong': '#0A577C', '--brand-soft': '#FAEDD1',
    '--strong-btn': '#2C4452', '--strong-btn-hover': '#1F323D', '--selected-bg': '#EAF3F7',
    '--ink': '#2E424D', '--ink-2': '#455E6B', '--muted': '#586C75',
  },
};

export const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function cloneDefaultThemes() {
  return JSON.parse(JSON.stringify(DEFAULT_THEMES));
}

export function normalizeThemeConfig(raw) {
  const cfg = { theme: 'azure', themes: cloneDefaultThemes() };
  if (!raw || typeof raw !== 'object') return cfg;
  if (THEME_IDS.includes(raw.theme)) cfg.theme = raw.theme;
  if (raw.themes && typeof raw.themes === 'object') {
    for (const id of THEME_IDS) {
      const src = raw.themes[id];
      if (!src || typeof src !== 'object') continue;
      for (const key of THEME_EDITABLE_VARS) {
        const value = String(src[key] || '').trim();
        if (HEX_RE.test(value)) cfg.themes[id][key] = value.toUpperCase();
      }
    }
  }
  return cfg;
}

export function loadThemeConfig(configPath) {
  try {
    if (!existsSync(configPath)) return normalizeThemeConfig(null);
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    return normalizeThemeConfig(raw);
  } catch {
    return normalizeThemeConfig(null);
  }
}

export function saveThemeConfig(configPath, cfg) {
  const dir = dirname(configPath);
  mkdirSync(dir, { recursive: true });
  const normalized = normalizeThemeConfig(cfg);
  const payload = {
    _comment: 'EnvKit 界面配色配置：theme 为当前启用主题（azure=澄空工作台，celery=芹菜翠绿，skyblue=晴空海蓝）；themes 为三套主题色板，颜色使用 #RRGGBB。',
    theme: normalized.theme,
    themes: normalized.themes,
  };
  const tmp = `${configPath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  renameSync(tmp, configPath);
  return normalized;
}

export function validateThemeColors(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: '配色数据格式不正确' };
  }
  const clean = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!THEME_EDITABLE_VARS.includes(key)) continue;
    const value = String(raw || '').trim().toUpperCase();
    if (!HEX_RE.test(value)) {
      return { ok: false, message: `颜色「${key}」格式不正确，请使用六位 HEX 色值，例如 #7953B1` };
    }
    clean[key] = value;
  }
  return { ok: true, colors: clean };
}
