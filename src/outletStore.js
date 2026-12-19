const fs = require('fs');
const path = require('path');
const defaultOutletsData = require('../data/defaultOutlets.json');

const USER_CONFIG_PATH = path.join(__dirname, '..', 'data', 'userConfig.json');
const IS_VERCEL = Boolean(process.env.VERCEL);

const VALID_LEANINGS = ['progressive', 'moderate', 'conservative', 'economy'];

const LEANING_META = {
  progressive: { key: 'progressive', label: '진보', description: '진보 성향 종합지·매체' },
  moderate: { key: 'moderate', label: '중도·통신', description: '통신사·방송·중도 성향 매체' },
  conservative: { key: 'conservative', label: '보수', description: '보수 성향 종합지·종편' },
  economy: { key: 'economy', label: '경제·전문', description: '경제·IT·산업 전문지' },
  unclassified: { key: 'unclassified', label: '기타·미분류', description: '아직 분류되지 않은 언론사' },
};

function loadDefaultOutlets() {
  return defaultOutletsData.map((item) => ({ ...item }));
}

function emptyUserConfig() {
  return {
    outletOverrides: {}, // { [oid]: { leaning, flagship } }
    customOutlets: [],   // [{ oid, name, leaning, flagship }]
    deletedOids: [],
    naverApi: { clientId: '', clientSecret: '' },
  };
}

function loadUserConfig() {
  // Vercel serverless filesystem is read-only; rely on env vars + client localStorage.
  if (IS_VERCEL || !fs.existsSync(USER_CONFIG_PATH)) {
    return emptyUserConfig();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, 'utf8'));
    return {
      outletOverrides: raw.outletOverrides || {},
      customOutlets: Array.isArray(raw.customOutlets) ? raw.customOutlets : [],
      deletedOids: Array.isArray(raw.deletedOids) ? raw.deletedOids : [],
      naverApi: {
        clientId: raw.naverApi?.clientId || '',
        clientSecret: raw.naverApi?.clientSecret || '',
      },
    };
  } catch {
    return emptyUserConfig();
  }
}

function saveUserConfig(config) {
  if (IS_VERCEL) {
    return false;
  }
  const dir = path.dirname(USER_CONFIG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(USER_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  return true;
}

function normalizeOid(oid) {
  const digits = String(oid || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.padStart(3, '0').slice(-3);
}

function getOutlets() {
  const defaults = loadDefaultOutlets();
  const config = loadUserConfig();
  const deletedSet = new Set(config.deletedOids);
  const byOid = new Map();

  for (const item of defaults) {
    if (deletedSet.has(item.oid)) continue;
    const override = config.outletOverrides[item.oid];
    byOid.set(item.oid, {
      oid: item.oid,
      name: override?.name || item.name,
      leaning: VALID_LEANINGS.includes(override?.leaning) ? override.leaning : item.leaning,
      flagship: typeof override?.flagship === 'boolean' ? override.flagship : Boolean(item.flagship),
      isCustom: false,
      isOverridden: Boolean(override),
    });
  }

  for (const item of config.customOutlets) {
    const oid = normalizeOid(item.oid);
    if (!oid || deletedSet.has(oid)) continue;
    byOid.set(oid, {
      oid,
      name: String(item.name || oid).trim(),
      leaning: VALID_LEANINGS.includes(item.leaning) ? item.leaning : 'moderate',
      flagship: Boolean(item.flagship),
      isCustom: true,
      isOverridden: false,
    });
  }

  return Array.from(byOid.values());
}

function getOutletMap() {
  const map = new Map();
  for (const o of getOutlets()) {
    map.set(o.oid, o);
  }
  return map;
}

function upsertOutlet({ oid, name, leaning, flagship }) {
  const normalizedOid = normalizeOid(oid);
  if (!normalizedOid) {
    throw new Error('유효한 언론사 코드(OID, 숫자 3자리)를 입력해 주세요.');
  }
  if (!VALID_LEANINGS.includes(leaning)) {
    throw new Error('유효하지 않은 성향 분류입니다.');
  }

  if (IS_VERCEL) {
    return {
      oid: normalizedOid,
      name: String(name || normalizedOid).trim(),
      leaning,
      flagship: Boolean(flagship),
      isCustom: !defaultOutletsData.some((d) => d.oid === normalizedOid),
      isOverridden: defaultOutletsData.some((d) => d.oid === normalizedOid),
    };
  }

  const config = loadUserConfig();
  const defaults = loadDefaultOutlets();
  const isDefault = defaults.some((d) => d.oid === normalizedOid);

  config.deletedOids = config.deletedOids.filter((id) => id !== normalizedOid);

  if (isDefault) {
    const existing = config.outletOverrides[normalizedOid] || {};
    config.outletOverrides[normalizedOid] = {
      ...existing,
      leaning,
      ...(typeof flagship === 'boolean' ? { flagship } : {}),
      ...(name ? { name: String(name).trim() } : {}),
    };
  } else {
    const idx = config.customOutlets.findIndex((o) => normalizeOid(o.oid) === normalizedOid);
    const entry = {
      oid: normalizedOid,
      name: String(name || normalizedOid).trim(),
      leaning,
      flagship: typeof flagship === 'boolean' ? flagship : false,
    };
    if (idx >= 0) {
      config.customOutlets[idx] = { ...config.customOutlets[idx], ...entry };
    } else {
      config.customOutlets.push(entry);
    }
  }

  saveUserConfig(config);
  return getOutletMap().get(normalizedOid);
}

function deleteCustomOutlet(oid) {
  if (IS_VERCEL) {
    return getOutlets();
  }
  const normalizedOid = normalizeOid(oid);
  const config = loadUserConfig();
  const defaults = loadDefaultOutlets();
  const isDefault = defaults.some((d) => d.oid === normalizedOid);

  if (isDefault) {
    delete config.outletOverrides[normalizedOid];
  } else {
    config.customOutlets = config.customOutlets.filter((o) => normalizeOid(o.oid) !== normalizedOid);
  }
  saveUserConfig(config);
  return getOutlets();
}

function resetOutlets() {
  if (IS_VERCEL) {
    return getOutlets();
  }
  const config = loadUserConfig();
  config.outletOverrides = {};
  config.customOutlets = [];
  config.deletedOids = [];
  saveUserConfig(config);
  return getOutlets();
}

function getApiCredentials() {
  const config = loadUserConfig();
  const envId = (process.env.NAVER_CLIENT_ID || '').trim();
  const envSecret = (process.env.NAVER_CLIENT_SECRET || '').trim();
  const fileId = (config.naverApi?.clientId || '').trim();
  const fileSecret = (config.naverApi?.clientSecret || '').trim();

  if (fileId && fileSecret) {
    return { clientId: fileId, clientSecret: fileSecret, source: 'settings' };
  }
  if (envId && envSecret) {
    return { clientId: envId, clientSecret: envSecret, source: 'env' };
  }
  return { clientId: '', clientSecret: '', source: 'none' };
}

function saveApiCredentials({ clientId, clientSecret }) {
  if (IS_VERCEL) {
    const err = new Error(
      'Vercel 배포 환경에서는 보안상 웹 화면에서 키를 저장할 수 없습니다. Vercel 프로젝트의 Settings → Environment Variables에 NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET을 등록해 주세요.'
    );
    err.status = 400;
    throw err;
  }
  const config = loadUserConfig();
  config.naverApi = {
    clientId: String(clientId || '').trim(),
    clientSecret: String(clientSecret || '').trim(),
  };
  saveUserConfig(config);
  return getMaskedApiStatus();
}

function getMaskedApiStatus() {
  const creds = getApiCredentials();
  const mask = (str) => {
    if (!str) return '';
    if (str.length <= 4) return '•'.repeat(str.length);
    return `${str.slice(0, 3)}${'•'.repeat(Math.min(8, str.length - 5))}${str.slice(-2)}`;
  };
  return {
    configured: Boolean(creds.clientId && creds.clientSecret),
    mode: creds.clientId && creds.clientSecret ? 'api' : 'scraper',
    source: creds.source,
    clientIdMasked: mask(creds.clientId),
    isVercel: IS_VERCEL,
    canSaveServerSettings: !IS_VERCEL,
  };
}

function extractNaverOidFromUrl(url) {
  if (!url) return '';
  const m1 = url.match(/n\.news\.naver\.com\/(?:mnews\/)?article\/(\d+)\/(\d+)/);
  if (m1) return normalizeOid(m1[1]);
  const m2 = url.match(/[?&]oid=(\d+)/);
  if (m2) return normalizeOid(m2[1]);
  return '';
}

function isNaverNewsUrl(url) {
  if (!url) return false;
  return /^https?:\/\/(n\.)?news\.naver\.com\//.test(url);
}

module.exports = {
  IS_VERCEL,
  VALID_LEANINGS,
  LEANING_META,
  normalizeOid,
  getOutlets,
  getOutletMap,
  upsertOutlet,
  deleteCustomOutlet,
  resetOutlets,
  getApiCredentials,
  saveApiCredentials,
  getMaskedApiStatus,
  extractNaverOidFromUrl,
  isNaverNewsUrl,
};
