const cheerio = require('cheerio');
const {
  getOutlets,
  getOutletMap,
  extractNaverOidFromUrl,
  isNaverNewsUrl,
  normalizeOid,
} = require('./outletStore');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (cache.size > 120) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, { timestamp: Date.now(), data });
}

function cleanText(text) {
  return String(text || '')
    .replace(/새 창 열림/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNaverNewsHtml(html, outletMap) {
  const $ = cheerio.load(html);
  const articles = [];
  const seen = new Set();

  // Primary parser for Naver's current sds-comps layout (data-heatmap-target=".nav")
  $('a[data-heatmap-target=".nav"]').each((_, navEl) => {
    const $nav = $(navEl);
    const naverUrl = ($nav.attr('href') || '').trim();
    if (!isNaverNewsUrl(naverUrl)) return;

    const canonicalUrl = naverUrl.split('?')[0];
    if (seen.has(canonicalUrl)) return;

    // Walk up to the enclosing article card that contains both profile and title
    let $card = $nav;
    for (let i = 0; i < 8; i += 1) {
      $card = $card.parent();
      if (!$card.length) break;
      if ($card.find('a[data-heatmap-target=".tit"]').length > 0) {
        break;
      }
    }

    const $tit = $card.find('a[data-heatmap-target=".tit"]').first();
    if (!$tit.length) return;

    const title = cleanText($tit.text());
    if (!title) return;

    const $body = $card.find('a[data-heatmap-target=".body"]').first();
    const summary = cleanText($body.text());

    const $prof = $card.find('a[data-heatmap-target=".prof"]').first();
    const pressHref = ($prof.attr('href') || '').trim();
    const pressNameRaw = cleanText($prof.text());

    let oid = extractNaverOidFromUrl(naverUrl);
    if (!oid && pressHref) {
      const m = pressHref.match(/media\.naver\.com\/press\/(\d+)/);
      if (m) oid = normalizeOid(m[1]);
    }

    const outlet = oid ? outletMap.get(oid) : null;
    const pressName = pressNameRaw || outlet?.name || (oid ? `언론사(${oid})` : '네이버 뉴스');

    const pressLogo =
      $card.find('.sds-comps-profile-source-thumb img').first().attr('src') || '';

    const thumbnail =
      $card.find('a[data-heatmap-target=".img"] img').first().attr('src') || '';

    let dateText = '';
    const subTexts = [];
    $card.find('.sds-comps-profile-info-subtext').each((__, subEl) => {
      const $sub = $(subEl);
      if ($sub.find('a[data-heatmap-target=".nav"]').length > 0) return;
      const t = cleanText($sub.text());
      if (t) subTexts.push(t);
    });
    // Prefer real timestamp/date over print section labels like "A19면 1단"
    dateText =
      subTexts.find((t) => /(전|어제|오늘|\d{4}\.\d{1,2}\.\d{1,2})/.test(t)) ||
      subTexts[0] ||
      '';

    const originUrl = ($tit.attr('href') || naverUrl).trim();

    seen.add(canonicalUrl);
    articles.push({
      id: canonicalUrl,
      title,
      summary,
      naverUrl,
      originUrl,
      thumbnail,
      pressOid: oid || 'unknown',
      pressName,
      pressLogo,
      leaning: outlet?.leaning || 'unclassified',
      dateText,
      pubTimestamp: 0,
      source: 'scraper',
    });
  });

  // Fallback parser for legacy list_news / news_area HTML if Naver serves it
  if (articles.length === 0) {
    $('.news_area').each((_, areaEl) => {
      const $area = $(areaEl);
      const $naverLink = $area
        .find('a.info')
        .filter((__, a) => isNaverNewsUrl($(a).attr('href') || ''))
        .first();
      if (!$naverLink.length) return;

      const naverUrl = ($naverLink.attr('href') || '').trim();
      const canonicalUrl = naverUrl.split('?')[0];
      if (seen.has(canonicalUrl)) return;

      const $tit = $area.find('a.news_tit').first();
      const title = cleanText($tit.attr('title') || $tit.text());
      if (!title) return;

      const summary = cleanText($area.find('.news_dsc').first().text());
      const pressNameRaw = cleanText($area.find('.info.press').first().text());
      const oid = extractNaverOidFromUrl(naverUrl);
      const outlet = oid ? outletMap.get(oid) : null;

      let dateText = '';
      $area.find('span.info').each((__, s) => {
        const t = cleanText($(s).text());
        if (/(전|^\d{4}\.)/.test(t) && !dateText) dateText = t;
      });

      seen.add(canonicalUrl);
      articles.push({
        id: canonicalUrl,
        title,
        summary,
        naverUrl,
        originUrl: ($tit.attr('href') || naverUrl).trim(),
        thumbnail: $area.find('img.thumb').first().attr('src') || '',
        pressOid: oid || 'unknown',
        pressName: pressNameRaw || outlet?.name || '네이버 뉴스',
        pressLogo: '',
        leaning: outlet?.leaning || 'unclassified',
        dateText,
        pubTimestamp: 0,
        source: 'scraper',
      });
    });
  }

  return articles;
}

async function fetchNaverSearchPage({ query, sort = 'relevance', oid = '' }) {
  const normalizedOid = oid ? normalizeOid(oid) : '';
  const cacheKey = `q:${query}|s:${sort}|o:${normalizedOid}`;
  const cached = getCache(cacheKey);
  if (cached) return { ...cached, fromCache: true };

  const params = new URLSearchParams({
    where: 'news',
    query,
    nso: sort === 'latest' ? 'so:dd,p:all' : 'so:r,p:all',
  });
  if (sort === 'latest') {
    params.set('sort', '1');
  } else {
    params.set('sort', '0');
  }
  if (normalizedOid) {
    params.set('mynews', '1');
    params.set('office_type', '1');
    params.set('office_section_code', '1');
    params.set('news_office_checked', `1${normalizedOid}`);
  }

  const url = `https://search.naver.com/search.naver?${params.toString()}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8',
      Accept: 'text/html,application/xhtml+xml',
    },
  });

  if (res.status === 403 || res.status === 429) {
    return { articles: [], rateLimited: true, status: res.status };
  }
  if (!res.ok) {
    return { articles: [], rateLimited: false, status: res.status, error: `HTTP ${res.status}` };
  }

  const html = await res.text();
  const outletMap = getOutletMap();
  const articles = parseNaverNewsHtml(html, outletMap);
  const result = { articles, rateLimited: false, status: res.status };
  setCache(cacheKey, result);
  return { ...result, fromCache: false };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithConcurrency(items, concurrency, fn, gapMs = 150) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await fn(items[idx], idx);
      if (gapMs > 0 && nextIdx < items.length) {
        await delay(gapMs);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function searchWithScraper({ query, sort = 'relevance', oids = null, perOutletLimit = 6 }) {
  const outletMap = getOutletMap();
  const seen = new Set();
  const articles = [];
  let rateLimited = false;
  const warnings = [];
  const fetchedOids = new Set();

  // Mode A: fetch specific outlets on demand ("+ 다른 언론사 불러오기")
  if (Array.isArray(oids) && oids.length > 0) {
    const targets = oids.map(normalizeOid).filter(Boolean).slice(0, 6);
    const batchResults = await runWithConcurrency(
      targets,
      2,
      (oid) => fetchNaverSearchPage({ query, sort, oid }),
      180
    );

    for (let i = 0; i < batchResults.length; i += 1) {
      const r = batchResults[i];
      if (r.rateLimited) {
        rateLimited = true;
        continue;
      }
      fetchedOids.add(targets[i]);
      let added = 0;
      for (const a of r.articles) {
        if (added >= perOutletLimit) break;
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        articles.push(a);
        added += 1;
      }
    }

    if (rateLimited) {
      warnings.push(
        '네이버에서 짧은 시간 내 다수 요청을 일시 제한(403)했습니다. 잠시 후 다시 시도하거나 API 설정에서 무료 네이버 Open API 키를 등록해 보세요.'
      );
    }

    return {
      articles,
      totalRaw: articles.length,
      rateLimited,
      warnings,
      fetchedOids: Array.from(fetchedOids),
      mode: 'scraper',
    };
  }

  // Mode B: balanced initial search (1 general + flagship outlets per leaning)
  const allOutlets = getOutlets();
  const leanings = ['progressive', 'moderate', 'conservative', 'economy'];
  const flagshipOids = [];

  for (const l of leanings) {
    const group = allOutlets.filter((o) => o.leaning === l);
    const flagships = group.filter((o) => o.flagship);
    const picks = (flagships.length > 0 ? flagships : group).slice(0, 1);
    for (const p of picks) {
      flagshipOids.push(p.oid);
    }
  }

  // First fetch general results (gives broader coverage across outlets immediately)
  const general = await fetchNaverSearchPage({ query, sort, oid: '' });
  if (general.rateLimited) {
    rateLimited = true;
  } else {
    for (const a of general.articles) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      articles.push(a);
    }
  }

  // Wait slightly then fetch 1 flagship outlet per leaning (max 4 requests -> gentle & avoids 403)
  if (!rateLimited && flagshipOids.length > 0) {
    await delay(140);
    const flagshipResults = await runWithConcurrency(
      flagshipOids,
      2,
      (oid) => fetchNaverSearchPage({ query, sort, oid }),
      180
    );

    for (let i = 0; i < flagshipResults.length; i += 1) {
      const r = flagshipResults[i];
      if (r.rateLimited) {
        rateLimited = true;
        continue;
      }
      const targetOid = flagshipOids[i];
      fetchedOids.add(targetOid);
      let added = 0;
      for (const a of r.articles) {
        if (added >= perOutletLimit) break;
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        // Ensure latest leaning override is reflected
        const o = outletMap.get(a.pressOid);
        if (o) {
          a.leaning = o.leaning;
          a.pressName = o.name;
        }
        articles.push(a);
        added += 1;
      }
    }
  }

  if (rateLimited) {
    warnings.push(
      '네이버에서 일시적으로 요청을 제한(403)하여 일부 언론사 기사만 표시됩니다. 잠시 후 다시 시도하거나 상단 "API 설정"에서 무료 네이버 Open API 키를 등록하면 훨씬 안정적으로 수집됩니다.'
    );
  }

  return {
    articles,
    totalRaw: articles.length,
    rateLimited,
    warnings,
    fetchedOids: Array.from(fetchedOids),
    mode: 'scraper',
  };
}

module.exports = {
  searchWithScraper,
  parseNaverNewsHtml,
};
