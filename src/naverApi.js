const { extractNaverOidFromUrl, isNaverNewsUrl, getOutletMap } = require('./outletStore');

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function formatKoreanDate(pubDateStr) {
  if (!pubDateStr) return '';
  const d = new Date(pubDateStr);
  if (Number.isNaN(d.getTime())) return pubDateStr;

  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin >= 0 && diffMin < 60) return `${Math.max(1, diffMin)}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour >= 0 && diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay >= 1 && diffDay <= 7) return `${diffDay}일 전`;

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}.`;
}

async function fetchNaverOpenApiBatch({ query, sort, start, display, clientId, clientSecret }) {
  const apiSort = sort === 'latest' ? 'date' : 'sim';
  const params = new URLSearchParams({
    query,
    display: String(display),
    start: String(start),
    sort: apiSort,
  });

  const url = `https://openapi.naver.com/v1/search/news.json?${params.toString()}`;
  const res = await fetch(url, {
    headers: {
      'X-Naver-Client-Id': clientId,
      'X-Naver-Client-Secret': clientSecret,
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`네이버 Open API 오류 (${res.status}): 키가 올바른지 확인해 주세요.`);
    err.status = res.status;
    err.details = errText;
    throw err;
  }

  return res.json();
}

async function searchWithNaverApi({ query, sort = 'relevance', credentials, pages = 2 }) {
  const outletMap = getOutletMap();
  const seenUrls = new Set();
  const articles = [];
  let totalRaw = 0;

  for (let p = 0; p < pages; p += 1) {
    const start = 1 + p * 100;
    const data = await fetchNaverOpenApiBatch({
      query,
      sort,
      start,
      display: 100,
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
    });
    if (p === 0) totalRaw = Number(data.total || 0);
    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length === 0) break;

    for (const item of items) {
      //Strictly keep only articles viewable on Naver News
      if (!isNaverNewsUrl(item.link)) continue;

      const canonicalUrl = item.link.split('?')[0];
      if (seenUrls.has(canonicalUrl)) continue;
      seenUrls.add(canonicalUrl);

      const oid = extractNaverOidFromUrl(item.link);
      const outlet = oid ? outletMap.get(oid) : null;
      const pubTimestamp = item.pubDate ? new Date(item.pubDate).getTime() : 0;

      articles.push({
        id: canonicalUrl,
        title: decodeHtmlEntities(item.title),
        summary: decodeHtmlEntities(item.description),
        naverUrl: item.link,
        originUrl: item.originallink || item.link,
        thumbnail: '',
        pressOid: oid || 'unknown',
        pressName: outlet?.name || (oid ? `언론사(${oid})` : '네이버 뉴스'),
        pressLogo: '',
        leaning: outlet?.leaning || 'unclassified',
        dateText: formatKoreanDate(item.pubDate),
        pubTimestamp: Number.isNaN(pubTimestamp) ? 0 : pubTimestamp,
        source: 'api',
      });
    }

    if (items.length < 100) break;
  }

  return {
    articles,
    totalRaw,
    rateLimited: false,
    warnings: [],
    mode: 'api',
  };
}

module.exports = {
  searchWithNaverApi,
};
