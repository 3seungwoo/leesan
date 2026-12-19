const LEANING_ORDER = ['progressive', 'moderate', 'conservative', 'economy'];

const LEANING_INFO = {
  progressive: { label: '진보', color: '#1d6f8a' },
  moderate: { label: '중도·통신', color: '#4e5b73' },
  conservative: { label: '보수', color: '#b2403a' },
  economy: { label: '경제·전문', color: '#2e6f4e' },
  unclassified: { label: '기타·미분류', color: '#78716c' },
};

const LOCAL_OUTLET_KEY = 'siseon_outlet_prefs_v1';

const state = {
  query: '',
  sort: 'relevance',
  mode: 'scraper',
  isVercel: false,
  canSaveServerSettings: true,
  apiStatus: { configured: false, mode: 'scraper', source: 'none', clientIdMasked: '' },
  defaultOutlets: [],
  outlets: [],
  articles: [],
  fetchedOids: new Set(),
  activeFilter: null, // null | 'progressive' | 'moderate' | 'conservative' | 'economy'
  outletModalFilter: 'all',
  outletModalSearch: '',
  loading: false,
  expandingLeaning: null,
};

function loadLocalOutletPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_OUTLET_KEY) || '{}');
    return {
      overrides: raw.overrides || {},
      custom: Array.isArray(raw.custom) ? raw.custom : [],
    };
  } catch {
    return { overrides: {}, custom: [] };
  }
}

function saveLocalOutletPrefs(prefs) {
  try {
    localStorage.setItem(LOCAL_OUTLET_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function mergeDefaultWithLocalPrefs(defaults) {
  const prefs = loadLocalOutletPrefs();
  const byOid = new Map();
  for (const item of defaults) {
    const ov = prefs.overrides[item.oid];
    byOid.set(item.oid, {
      ...item,
      name: ov?.name || item.name,
      leaning: ov?.leaning || item.leaning,
      flagship: typeof ov?.flagship === 'boolean' ? ov.flagship : Boolean(item.flagship),
      isCustom: false,
      isOverridden: Boolean(ov),
    });
  }
  for (const item of prefs.custom) {
    const oid = String(item.oid || '').replace(/\D/g, '').padStart(3, '0').slice(-3);
    if (!oid) continue;
    byOid.set(oid, {
      oid,
      name: String(item.name || oid).trim(),
      leaning: item.leaning || 'moderate',
      flagship: Boolean(item.flagship),
      isCustom: true,
      isOverridden: false,
    });
  }
  return Array.from(byOid.values());
}

const els = {
  brandResetBtn: document.getElementById('brandResetBtn'),
  modeBadge: document.getElementById('modeBadge'),
  modeBadgeText: document.getElementById('modeBadgeText'),
  openOutletsBtn: document.getElementById('openOutletsBtn'),
  openApiBtn: document.getElementById('openApiBtn'),

  searchSection: document.getElementById('searchSection'),
  searchForm: document.getElementById('searchForm'),
  searchInput: document.getElementById('searchInput'),
  clearInputBtn: document.getElementById('clearInputBtn'),
  searchSubmitBtn: document.getElementById('searchSubmitBtn'),
  sortBtns: Array.from(document.querySelectorAll('.sort-btn')),
  topicChips: Array.from(document.querySelectorAll('.chip[data-topic]')),

  noticeBanner: document.getElementById('noticeBanner'),
  noticeText: document.getElementById('noticeText'),
  noticeApiBtn: document.getElementById('noticeApiBtn'),
  noticeRetryBtn: document.getElementById('noticeRetryBtn'),

  statsPanel: document.getElementById('statsPanel'),
  resultsHeading: document.getElementById('resultsHeading'),
  totalCountText: document.getElementById('totalCountText'),
  resetFilterBtn: document.getElementById('resetFilterBtn'),
  ratioBar: document.getElementById('ratioBar'),
  statCards: document.getElementById('statCards'),
  outletBreakdown: document.getElementById('outletBreakdown'),

  loadingState: document.getElementById('loadingState'),
  loadingText: document.getElementById('loadingText'),
  welcomeGuide: document.getElementById('welcomeGuide'),
  resultsGrid: document.getElementById('resultsGrid'),
  unclassifiedSection: document.getElementById('unclassifiedSection'),
  unclassifiedCount: document.getElementById('unclassifiedCount'),
  unclassifiedGrid: document.getElementById('unclassifiedGrid'),

  outletsModal: document.getElementById('outletsModal'),
  addOutletForm: document.getElementById('addOutletForm'),
  newOutletOid: document.getElementById('newOutletOid'),
  newOutletName: document.getElementById('newOutletName'),
  newOutletLeaning: document.getElementById('newOutletLeaning'),
  outletSearchInput: document.getElementById('outletSearchInput'),
  outletFilterPills: Array.from(document.querySelectorAll('#outletFilterPills .pill')),
  outletTableBody: document.getElementById('outletTableBody'),
  resetOutletsBtn: document.getElementById('resetOutletsBtn'),

  apiModal: document.getElementById('apiModal'),
  apiStatusBox: document.getElementById('apiStatusBox'),
  apiSettingsForm: document.getElementById('apiSettingsForm'),
  apiClientId: document.getElementById('apiClientId'),
  apiClientSecret: document.getElementById('apiClientSecret'),
  apiFormError: document.getElementById('apiFormError'),
  clearApiBtn: document.getElementById('clearApiBtn'),

  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2600);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function updateModeBadge() {
  const isApi = state.apiStatus.configured;
  els.modeBadge.classList.toggle('api-active', isApi);
  els.modeBadgeText.textContent = isApi ? '네이버 Open API 모드' : '기본 검색 모드';
}

function computeStats(articles) {
  const counts = { progressive: 0, moderate: 0, conservative: 0, economy: 0, unclassified: 0 };
  const outletMap = new Map();

  for (const a of articles) {
    const k = Object.prototype.hasOwnProperty.call(counts, a.leaning) ? a.leaning : 'unclassified';
    counts[k] += 1;

    const ok = a.pressOid || a.pressName;
    if (!outletMap.has(ok)) {
      outletMap.set(ok, { oid: a.pressOid, name: a.pressName, leaning: k, count: 0 });
    }
    outletMap.get(ok).count += 1;
  }

  const classifiedTotal = counts.progressive + counts.moderate + counts.conservative + counts.economy;
  const ratios = {};
  for (const l of LEANING_ORDER) {
    ratios[l] = classifiedTotal ? Number(((counts[l] / classifiedTotal) * 100).toFixed(1)) : 0;
  }

  return {
    total: articles.length,
    classifiedTotal,
    counts,
    ratios,
    outlets: Array.from(outletMap.values()).sort((a, b) => b.count - a.count),
  };
}

function getOutletByOid(oid) {
  return state.outlets.find((o) => o.oid === oid);
}

function reapplyOutletsToArticles() {
  const map = new Map(state.outlets.map((o) => [o.oid, o]));
  state.articles = state.articles.map((a) => {
    const match = map.get(a.pressOid);
    if (!match) return a;
    return { ...a, leaning: match.leaning, pressName: match.name };
  });
}

function renderNotice(messages = []) {
  if (!messages || messages.length === 0) {
    els.noticeBanner.classList.add('hidden');
    return;
  }
  els.noticeText.textContent = messages.join(' ');
  els.noticeBanner.classList.remove('hidden');
}

function renderStats() {
  const stats = computeStats(state.articles);
  const modeLabel = state.mode === 'api' ? 'Open API' : '기본 검색';
  els.resultsHeading.textContent = `“${state.query}” 비교 결과`;
  els.totalCountText.textContent = `총 ${stats.total}건 · ${modeLabel}`;
  els.resetFilterBtn.classList.toggle('hidden', !state.activeFilter);

  // Stacked horizontal ratio bar
  if (stats.classifiedTotal === 0) {
    els.ratioBar.innerHTML = '';
  } else {
    els.ratioBar.innerHTML = LEANING_ORDER.map((l) => {
      const pct = stats.ratios[l];
      if (pct <= 0) return '';
      const dimmed = state.activeFilter && state.activeFilter !== l ? 'dimmed' : '';
      return `<button type="button" class="ratio-seg seg-${l} ${dimmed}" data-leaning="${l}" style="width:${pct}%" title="${LEANING_INFO[l].label}: ${stats.counts[l]}건 (${pct}%)" aria-label="${LEANING_INFO[l].label} ${pct}%"></button>`;
    }).join('');
  }

  // Stat cards
  els.statCards.innerHTML = LEANING_ORDER.map((l) => {
    const active = state.activeFilter === l ? 'active' : '';
    return `
      <button type="button" class="stat-card ${active}" data-leaning="${l}">
        <span class="stat-label-wrap">
          <span class="stat-dot" style="background:${LEANING_INFO[l].color}"></span>
          <span class="stat-label">${LEANING_INFO[l].label}</span>
        </span>
        <span class="stat-numbers">
          <span class="stat-pct">${stats.ratios[l]}%</span>
          <span class="stat-cnt">${stats.counts[l]}건</span>
        </span>
      </button>
    `;
  }).join('');

  // Top outlet breakdown chips
  if (stats.outlets.length === 0) {
    els.outletBreakdown.innerHTML = '';
  } else {
    const top = stats.outlets.slice(0, 14);
    els.outletBreakdown.innerHTML =
      `<span class="breakdown-label">참여 언론사 ${stats.outlets.length}곳</span>` +
      top
        .map((o) => {
          const color = LEANING_INFO[o.leaning]?.color || '#78716c';
          return `<span class="outlet-chip"><span class="chip-dot" style="background:${color}"></span>${escapeHtml(o.name)} <strong>${o.count}</strong></span>`;
        })
        .join('') +
      (stats.outlets.length > 14
        ? `<span class="outlet-chip">외 ${stats.outlets.length - 14}곳</span>`
        : '');
  }

  els.statsPanel.classList.remove('hidden');
}

function buildArticleCardHtml(article, { showClassifySelect = false } = {}) {
  const color = LEANING_INFO[article.leaning]?.color || '#78716c';
  const initial = (article.pressName || 'N').slice(0, 1);
  const logoHtml = article.pressLogo
    ? `<img class="press-logo" src="${escapeHtml(article.pressLogo)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
    : `<span class="press-avatar" style="background:${color}">${escapeHtml(initial)}</span>`;

  const thumbHtml = article.thumbnail
    ? `<img class="article-thumb" src="${escapeHtml(article.thumbnail)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
    : '';

  const classifyHtml = showClassifySelect
    ? `
      <select class="inline-classify" data-oid="${escapeHtml(article.pressOid)}" data-name="${escapeHtml(article.pressName)}" aria-label="${escapeHtml(article.pressName)} 성향 지정">
        <option value="">성향 지정...</option>
        <option value="progressive">진보로 분류</option>
        <option value="moderate">중도·통신으로 분류</option>
        <option value="conservative">보수로 분류</option>
        <option value="economy">경제·전문으로 분류</option>
      </select>
    `
    : '';

  return `
    <article class="article-card">
      <div class="article-meta">
        <span class="press-info">
          ${logoHtml}
          <span class="press-name">${escapeHtml(article.pressName)}</span>
        </span>
        <span class="article-date">${escapeHtml(article.dateText)}</span>
      </div>
      <div class="article-content">
        <div class="article-text">
          <a class="article-title" href="${escapeHtml(article.naverUrl)}" target="_blank" rel="noopener noreferrer">
            ${escapeHtml(article.title)}
          </a>
          ${article.summary ? `<p class="article-summary">${escapeHtml(article.summary)}</p>` : ''}
        </div>
        ${thumbHtml}
      </div>
      <div class="article-footer">
        <a class="naver-link" href="${escapeHtml(article.naverUrl)}" target="_blank" rel="noopener noreferrer">
          <span class="n-badge">N</span>
          네이버 뉴스 ↗
        </a>
        ${classifyHtml}
      </div>
    </article>
  `;
}

function getUnfetchedOutletsForLeaning(leaning) {
  return state.outlets.filter(
    (o) => o.leaning === leaning && !state.fetchedOids.has(o.oid)
  );
}

function renderResults() {
  const grouped = {
    progressive: [],
    moderate: [],
    conservative: [],
    economy: [],
    unclassified: [],
  };

  for (const a of state.articles) {
    if (Object.prototype.hasOwnProperty.call(grouped, a.leaning)) {
      grouped[a.leaning].push(a);
    } else {
      grouped.unclassified.push(a);
    }
  }

  const visibleLeanings = state.activeFilter ? [state.activeFilter] : LEANING_ORDER;
  els.resultsGrid.classList.toggle('filtered-single', Boolean(state.activeFilter));

  els.resultsGrid.innerHTML = visibleLeanings
    .map((l) => {
      const items = grouped[l];
      const remaining = getUnfetchedOutletsForLeaning(l);
      const isExpanding = state.expandingLeaning === l;

      const expandBtnHtml =
        remaining.length > 0
          ? `<button type="button" class="expand-btn" data-expand="${l}" ${isExpanding ? 'disabled' : ''}>
              ${isExpanding ? '불러오는 중...' : '+ 다른 언론사'}
            </button>`
          : '';

      const bodyHtml =
        items.length > 0
          ? items.map((a) => buildArticleCardHtml(a)).join('')
          : `<div class="column-empty">
               <p>현재 결과에 ${LEANING_INFO[l].label} 언론사의<br/>네이버 뉴스 기사가 없습니다.</p>
               ${
                 remaining.length > 0
                   ? `<button type="button" class="btn btn-sm btn-ghost" data-expand="${l}" ${isExpanding ? 'disabled' : ''}>
                        ${isExpanding ? '불러오는 중...' : `${LEANING_INFO[l].label} 언론사 추가 조회`}
                      </button>`
                   : ''
               }
             </div>`;

      return `
        <section class="leaning-column" data-leaning="${l}">
          <header class="column-header">
            <div class="col-title-wrap">
              <h3 class="col-title">${LEANING_INFO[l].label}</h3>
              <span class="count-pill">${items.length}</span>
            </div>
            ${expandBtnHtml}
          </header>
          <div class="column-body">
            ${bodyHtml}
          </div>
        </section>
      `;
    })
    .join('');

  els.resultsGrid.classList.remove('hidden');

  // Unclassified section
  if (grouped.unclassified.length > 0 && !state.activeFilter) {
    els.unclassifiedCount.textContent = String(grouped.unclassified.length);
    els.unclassifiedGrid.innerHTML = grouped.unclassified
      .map((a) => buildArticleCardHtml(a, { showClassifySelect: true }))
      .join('');
    els.unclassifiedSection.classList.remove('hidden');
  } else {
    els.unclassifiedSection.classList.add('hidden');
  }

  renderStats();
}

async function performSearch(query) {
  const q = String(query || '').trim();
  if (!q) return;

  state.query = q;
  state.loading = true;
  state.activeFilter = null;
  state.fetchedOids = new Set();
  els.searchInput.value = q;
  els.clearInputBtn.classList.remove('hidden');

  els.searchSection.classList.add('compact');
  els.welcomeGuide.classList.add('hidden');
  els.resultsGrid.classList.add('hidden');
  els.unclassifiedSection.classList.add('hidden');
  els.statsPanel.classList.add('hidden');
  els.loadingText.textContent = `“${q}” 관련 네이버 뉴스를 성향별로 모으고 있습니다...`;
  els.loadingState.classList.remove('hidden');
  els.searchSubmitBtn.disabled = true;
  renderNotice([]);

  try {
    const res = await fetch(
      `/api/search?q=${encodeURIComponent(q)}&sort=${encodeURIComponent(state.sort)}`
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '기사를 불러오지 못했습니다.');
    }

    state.articles = data.articles || [];
    state.mode = data.mode || 'scraper';
    state.fetchedOids = new Set(data.fetchedOids || []);
    // Mark outlets that already appeared in Open API or general results if needed?
    // Keep fetchedOids strictly as explicitly queried OIDs so "+ 다른 언론사" always works predictably.

    if (data.warnings && data.warnings.length > 0) {
      renderNotice(data.warnings);
    }

    renderResults();
  } catch (err) {
    renderNotice([err.message || '검색 중 오류가 발생했습니다.']);
    els.resultsGrid.classList.add('hidden');
    els.statsPanel.classList.add('hidden');
  } finally {
    state.loading = false;
    els.loadingState.classList.add('hidden');
    els.searchSubmitBtn.disabled = false;
  }
}

async function expandLeaning(leaning) {
  if (!state.query || state.expandingLeaning) return;
  const remaining = getUnfetchedOutletsForLeaning(leaning);
  if (remaining.length === 0) {
    showToast('등록된 언론사를 모두 불러왔습니다.');
    return;
  }

  // Gently request 2 outlets at a time to stay friendly with Naver rate limits
  const batch = remaining.slice(0, 2);
  const oids = batch.map((o) => o.oid).join(',');

  state.expandingLeaning = leaning;
  renderResults();

  try {
    const res = await fetch(
      `/api/search?q=${encodeURIComponent(state.query)}&sort=${encodeURIComponent(state.sort)}&oids=${encodeURIComponent(oids)}`
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '추가 기사를 불러오지 못했습니다.');

    for (const oid of data.fetchedOids || []) {
      state.fetchedOids.add(oid);
    }

    const existingIds = new Set(state.articles.map((a) => a.id));
    let addedCount = 0;
    for (const a of data.articles || []) {
      if (!existingIds.has(a.id)) {
        state.articles.push(a);
        existingIds.add(a.id);
        addedCount += 1;
      }
    }

    if (data.warnings && data.warnings.length > 0) {
      renderNotice(data.warnings);
    }

    const names = batch.map((o) => o.name).join(', ');
    if (addedCount > 0) {
      showToast(`${names}에서 ${addedCount}건을 추가했습니다.`);
    } else if (!data.rateLimited) {
      showToast(`${names}에 추가 네이버 뉴스 기사가 없습니다.`);
    }
  } catch (err) {
    showToast(err.message || '추가 조회 중 오류가 발생했습니다.');
  } finally {
    state.expandingLeaning = null;
    renderResults();
  }
}

function toggleFilter(leaning) {
  state.activeFilter = state.activeFilter === leaning ? null : leaning;
  renderResults();
}

/* Outlet Management Modal */
function renderOutletTable() {
  const keyword = state.outletModalSearch.trim().toLowerCase();
  const filter = state.outletModalFilter;

  const filtered = state.outlets.filter((o) => {
    if (filter !== 'all' && o.leaning !== filter) return false;
    if (keyword && !o.name.toLowerCase().includes(keyword) && !o.oid.includes(keyword)) return false;
    return true;
  });

  if (filtered.length === 0) {
    els.outletTableBody.innerHTML =
      '<tr><td colspan="5" style="text-align:center;color:#71717a;padding:24px;">일치하는 언론사가 없습니다.</td></tr>';
    return;
  }

  els.outletTableBody.innerHTML = filtered
    .map(
      (o) => `
      <tr>
        <td class="oid-cell">${escapeHtml(o.oid)}</td>
        <td>
          <strong>${escapeHtml(o.name)}</strong>
          ${o.isCustom ? '<span class="tag-custom">추가됨</span>' : ''}
        </td>
        <td>
          <select class="outlet-leaning-select" data-oid="${escapeHtml(o.oid)}">
            ${LEANING_ORDER.map(
              (l) => `<option value="${l}" ${o.leaning === l ? 'selected' : ''}>${LEANING_INFO[l].label}</option>`
            ).join('')}
          </select>
        </td>
        <td>
          <input type="checkbox" class="outlet-flagship-check" data-oid="${escapeHtml(o.oid)}" ${o.flagship ? 'checked' : ''} />
        </td>
        <td style="text-align:right">
          ${
            o.isCustom || o.isOverridden
              ? `<button type="button" class="btn btn-sm btn-ghost outlet-del-btn" data-oid="${escapeHtml(o.oid)}">${o.isCustom ? '삭제' : '원복'}</button>`
              : ''
          }
        </td>
      </tr>
    `
    )
    .join('');
}

async function saveOutletUpdate(payload) {
  if (state.isVercel) {
    const oid = String(payload.oid || '').replace(/\D/g, '').padStart(3, '0').slice(-3);
    if (!oid) throw new Error('유효한 언론사 코드(OID, 숫자 3자리)를 입력해 주세요.');
    const prefs = loadLocalOutletPrefs();
    const isDefault = state.defaultOutlets.some((d) => d.oid === oid);
    if (isDefault) {
      const existing = prefs.overrides[oid] || {};
      prefs.overrides[oid] = {
        ...existing,
        leaning: payload.leaning,
        ...(typeof payload.flagship === 'boolean' ? { flagship: payload.flagship } : {}),
        ...(payload.name ? { name: String(payload.name).trim() } : {}),
      };
    } else {
      const idx = prefs.custom.findIndex((o) => o.oid === oid);
      const entry = {
        oid,
        name: String(payload.name || oid).trim(),
        leaning: payload.leaning,
        flagship: Boolean(payload.flagship),
      };
      if (idx >= 0) prefs.custom[idx] = { ...prefs.custom[idx], ...entry };
      else prefs.custom.push(entry);
    }
    saveLocalOutletPrefs(prefs);
    state.outlets = mergeDefaultWithLocalPrefs(state.defaultOutlets);
    reapplyOutletsToArticles();
    renderOutletTable();
    if (state.articles.length > 0) renderResults();
    return state.outlets.find((o) => o.oid === oid);
  }

  const res = await fetch('/api/outlets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '저장에 실패했습니다.');
  state.outlets = data.outlets;
  reapplyOutletsToArticles();
  renderOutletTable();
  if (state.articles.length > 0) renderResults();
  return data.outlet;
}

/* API Settings Modal */
function renderApiModalStatus() {
  const s = state.apiStatus;
  if (s.configured) {
    const srcText = s.source === 'env' ? '환경 변수' : '웹 설정';
    els.apiStatusBox.className = 'api-status-box connected';
    els.apiStatusBox.innerHTML = `<strong>네이버 Open API 연동됨</strong> (${srcText}) · Client ID: <code>${escapeHtml(s.clientIdMasked)}</code>`;
  } else {
    els.apiStatusBox.className = 'api-status-box';
    els.apiStatusBox.innerHTML = state.canSaveServerSettings
      ? '현재 <strong>기본 검색 모드</strong>(API 키 불필요)로 동작 중입니다. 아래에 키를 입력하면 공식 Open API 모드로 전환됩니다.'
      : '현재 <strong>기본 검색 모드</strong>로 동작 중입니다. Vercel 배포 환경에서는 보안을 위해 프로젝트 환경 변수(<code>NAVER_CLIENT_ID</code>, <code>NAVER_CLIENT_SECRET</code>)로 API 키를 설정합니다.';
  }

  const fields = els.apiSettingsForm.querySelectorAll('.field, .modal-footer.flush');
  fields.forEach((el) => el.classList.toggle('hidden', !state.canSaveServerSettings));
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
}

function closeModal(modalEl) {
  modalEl.classList.add('hidden');
}

async function init() {
  try {
    const res = await fetch('/api/meta');
    const data = await res.json();
    state.isVercel = Boolean(data.isVercel);
    state.canSaveServerSettings = data.canSaveServerSettings !== false;
    state.defaultOutlets = data.outlets || [];
    state.outlets = state.isVercel
      ? mergeDefaultWithLocalPrefs(state.defaultOutlets)
      : state.defaultOutlets;
    state.apiStatus = data.apiStatus || state.apiStatus;
    updateModeBadge();
  } catch {
    showToast('서버 초기 정보를 불러오지 못했습니다.');
  }

  // Search form
  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    performSearch(els.searchInput.value);
  });

  els.searchInput.addEventListener('input', () => {
    els.clearInputBtn.classList.toggle('hidden', !els.searchInput.value);
  });

  els.clearInputBtn.addEventListener('click', () => {
    els.searchInput.value = '';
    els.clearInputBtn.classList.add('hidden');
    els.searchInput.focus();
  });

  els.brandResetBtn.addEventListener('click', () => {
    state.query = '';
    state.articles = [];
    state.activeFilter = null;
    els.searchInput.value = '';
    els.clearInputBtn.classList.add('hidden');
    els.searchSection.classList.remove('compact');
    els.welcomeGuide.classList.remove('hidden');
    els.statsPanel.classList.add('hidden');
    els.resultsGrid.classList.add('hidden');
    els.unclassifiedSection.classList.add('hidden');
    renderNotice([]);
  });

  els.sortBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSort = btn.dataset.sort;
      if (state.sort === nextSort) return;
      state.sort = nextSort;
      els.sortBtns.forEach((b) => b.classList.toggle('active', b === btn));
      if (state.query) performSearch(state.query);
    });
  });

  els.topicChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      performSearch(chip.dataset.topic);
    });
  });

  els.noticeRetryBtn.addEventListener('click', () => {
    if (state.query) performSearch(state.query);
  });

  els.noticeApiBtn.addEventListener('click', () => {
    renderApiModalStatus();
    els.apiFormError.classList.add('hidden');
    openModal(els.apiModal);
  });

  // Ratio bar & stat card filtering
  els.ratioBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-leaning]');
    if (btn) toggleFilter(btn.dataset.leaning);
  });

  els.statCards.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-leaning]');
    if (btn) toggleFilter(btn.dataset.leaning);
  });

  els.resetFilterBtn.addEventListener('click', () => {
    state.activeFilter = null;
    renderResults();
  });

  // Expand outlets button delegation
  els.resultsGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-expand]');
    if (btn) expandLeaning(btn.dataset.expand);
  });

  // Inline classification for unclassified outlets
  els.unclassifiedGrid.addEventListener('change', async (e) => {
    const sel = e.target.closest('.inline-classify');
    if (!sel || !sel.value) return;
    try {
      await saveOutletUpdate({
        oid: sel.dataset.oid,
        name: sel.dataset.name,
        leaning: sel.value,
      });
      showToast(`${sel.dataset.name} → ${LEANING_INFO[sel.value].label}(으)로 분류했습니다.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Modals open/close
  els.openOutletsBtn.addEventListener('click', () => {
    renderOutletTable();
    openModal(els.outletsModal);
  });

  els.openApiBtn.addEventListener('click', () => {
    renderApiModalStatus();
    els.apiFormError.classList.add('hidden');
    openModal(els.apiModal);
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(document.getElementById(btn.dataset.close));
    });
  });

  [els.outletsModal, els.apiModal].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal(els.outletsModal);
      closeModal(els.apiModal);
    }
  });

  // Outlet modal actions
  els.addOutletForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const saved = await saveOutletUpdate({
        oid: els.newOutletOid.value,
        name: els.newOutletName.value,
        leaning: els.newOutletLeaning.value,
      });
      els.newOutletOid.value = '';
      els.newOutletName.value = '';
      showToast(`${saved.name}(${saved.oid}) 저장 완료`);
    } catch (err) {
      showToast(err.message);
    }
  });

  els.outletSearchInput.addEventListener('input', (e) => {
    state.outletModalSearch = e.target.value;
    renderOutletTable();
  });

  els.outletFilterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      state.outletModalFilter = pill.dataset.filter;
      els.outletFilterPills.forEach((p) => p.classList.toggle('active', p === pill));
      renderOutletTable();
    });
  });

  els.outletTableBody.addEventListener('change', async (e) => {
    const sel = e.target.closest('.outlet-leaning-select');
    if (sel) {
      const o = getOutletByOid(sel.dataset.oid);
      if (!o) return;
      try {
        await saveOutletUpdate({ oid: o.oid, name: o.name, leaning: sel.value, flagship: o.flagship });
        showToast(`${o.name} → ${LEANING_INFO[sel.value].label}`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const chk = e.target.closest('.outlet-flagship-check');
    if (chk) {
      const o = getOutletByOid(chk.dataset.oid);
      if (!o) return;
      try {
        await saveOutletUpdate({ oid: o.oid, name: o.name, leaning: o.leaning, flagship: chk.checked });
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  els.outletTableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('.outlet-del-btn');
    if (!btn) return;
    const oid = btn.dataset.oid;
    if (state.isVercel) {
      const prefs = loadLocalOutletPrefs();
      delete prefs.overrides[oid];
      prefs.custom = prefs.custom.filter((o) => o.oid !== oid);
      saveLocalOutletPrefs(prefs);
      state.outlets = mergeDefaultWithLocalPrefs(state.defaultOutlets);
      reapplyOutletsToArticles();
      renderOutletTable();
      if (state.articles.length > 0) renderResults();
      showToast('언론사 설정을 복원/삭제했습니다.');
      return;
    }
    try {
      const res = await fetch(`/api/outlets/${encodeURIComponent(oid)}`, { method: 'DELETE' });
      const data = await res.json();
      state.outlets = data.outlets;
      reapplyOutletsToArticles();
      renderOutletTable();
      if (state.articles.length > 0) renderResults();
      showToast('언론사 설정을 복원/삭제했습니다.');
    } catch {
      showToast('처리에 실패했습니다.');
    }
  });

  els.resetOutletsBtn.addEventListener('click', async () => {
    if (!confirm('모든 언론사 분류 변경 사항을 기본값으로 되돌릴까요?')) return;
    if (state.isVercel) {
      saveLocalOutletPrefs({ overrides: {}, custom: [] });
      state.outlets = mergeDefaultWithLocalPrefs(state.defaultOutlets);
      reapplyOutletsToArticles();
      renderOutletTable();
      if (state.articles.length > 0) renderResults();
      showToast('기본 언론사 분류로 복원했습니다.');
      return;
    }
    const res = await fetch('/api/outlets/reset', { method: 'POST' });
    const data = await res.json();
    state.outlets = data.outlets;
    reapplyOutletsToArticles();
    renderOutletTable();
    if (state.articles.length > 0) renderResults();
    showToast('기본 언론사 분류로 복원했습니다.');
  });

  // API modal actions
  els.apiSettingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.apiFormError.classList.add('hidden');
    try {
      const res = await fetch('/api/settings/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: els.apiClientId.value.trim(),
          clientSecret: els.apiClientSecret.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '저장에 실패했습니다.');
      state.apiStatus = data;
      updateModeBadge();
      renderApiModalStatus();
      els.apiClientId.value = '';
      els.apiClientSecret.value = '';
      closeModal(els.apiModal);
      showToast(data.configured ? '네이버 Open API 모드로 전환했습니다.' : '기본 검색 모드로 전환했습니다.');
    } catch (err) {
      els.apiFormError.textContent = err.message;
      els.apiFormError.classList.remove('hidden');
    }
  });

  els.clearApiBtn.addEventListener('click', async () => {
    const res = await fetch('/api/settings/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: '', clientSecret: '' }),
    });
    const data = await res.json();
    state.apiStatus = data;
    updateModeBadge();
    renderApiModalStatus();
    els.apiClientId.value = '';
    els.apiClientSecret.value = '';
    showToast('기본 검색 모드로 전환했습니다.');
  });
}

init();
