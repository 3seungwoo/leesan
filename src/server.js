require('dotenv').config();
const path = require('path');
const express = require('express');
const {
  IS_VERCEL,
  VALID_LEANINGS,
  LEANING_META,
  getOutlets,
  getOutletMap,
  upsertOutlet,
  deleteCustomOutlet,
  resetOutlets,
  getApiCredentials,
  saveApiCredentials,
  getMaskedApiStatus,
} = require('./outletStore');
const { searchWithNaverApi } = require('./naverApi');
const { searchWithScraper } = require('./naverScraper');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

function buildStats(articles) {
  const counts = {
    progressive: 0,
    moderate: 0,
    conservative: 0,
    economy: 0,
    unclassified: 0,
  };
  const outletCounts = {};

  for (const a of articles) {
    const key = Object.prototype.hasOwnProperty.call(counts, a.leaning)
      ? a.leaning
      : 'unclassified';
    counts[key] += 1;

    const pressKey = a.pressOid || a.pressName;
    if (!outletCounts[pressKey]) {
      outletCounts[pressKey] = {
        oid: a.pressOid,
        name: a.pressName,
        leaning: key,
        count: 0,
      };
    }
    outletCounts[pressKey].count += 1;
  }

  const classifiedTotal =
    counts.progressive + counts.moderate + counts.conservative + counts.economy;
  const total = articles.length;

  return {
    total,
    classifiedTotal,
    counts,
    ratios: {
      progressive: classifiedTotal ? Number(((counts.progressive / classifiedTotal) * 100).toFixed(1)) : 0,
      moderate: classifiedTotal ? Number(((counts.moderate / classifiedTotal) * 100).toFixed(1)) : 0,
      conservative: classifiedTotal ? Number(((counts.conservative / classifiedTotal) * 100).toFixed(1)) : 0,
      economy: classifiedTotal ? Number(((counts.economy / classifiedTotal) * 100).toFixed(1)) : 0,
    },
    outlets: Object.values(outletCounts).sort((a, b) => b.count - a.count),
  };
}

app.get('/api/meta', (req, res) => {
  res.json({
    leanings: LEANING_META,
    validLeanings: VALID_LEANINGS,
    apiStatus: getMaskedApiStatus(),
    outlets: getOutlets(),
    isVercel: IS_VERCEL,
    canSaveServerSettings: !IS_VERCEL,
  });
});

app.get('/api/search', async (req, res) => {
  const query = String(req.query.q || '').trim();
  const sort = req.query.sort === 'latest' ? 'latest' : 'relevance';
  const requestedMode = req.query.mode || 'auto'; // auto | api | scraper
  const oidsParam = String(req.query.oids || '').trim();

  if (!query) {
    return res.status(400).json({ error: '검색할 주제를 입력해 주세요.' });
  }

  try {
    const creds = getApiCredentials();
    let result;

    // Targeted per-outlet expansion always uses scraper (Open API doesn't support OID filtering)
    if (oidsParam) {
      const oids = oidsParam.split(',').map((s) => s.trim()).filter(Boolean);
      result = await searchWithScraper({ query, sort, oids, perOutletLimit: 6 });
    } else if (requestedMode !== 'scraper' && creds.clientId && creds.clientSecret) {
      result = await searchWithNaverApi({ query, sort, credentials: creds, pages: 2 });
    } else {
      result = await searchWithScraper({ query, sort, perOutletLimit: 6 });
    }

    // Re-apply latest user outlet mappings in case cached articles exist
    const outletMap = getOutletMap();
    const articles = result.articles.map((a) => {
      const outlet = outletMap.get(a.pressOid);
      if (!outlet) return a;
      return { ...a, leaning: outlet.leaning, pressName: outlet.name };
    });

    if (sort === 'latest' && result.mode === 'api') {
      articles.sort((a, b) => (b.pubTimestamp || 0) - (a.pubTimestamp || 0));
    }

    const stats = buildStats(articles);

    return res.json({
      query,
      sort,
      mode: result.mode,
      totalRaw: result.totalRaw,
      rateLimited: result.rateLimited,
      warnings: result.warnings || [],
      fetchedOids: result.fetchedOids || [],
      stats,
      articles,
    });
  } catch (err) {
    console.error('[Search Error]', err);
    return res.status(err.status || 500).json({
      error: err.message || '뉴스를 불러오는 중 오류가 발생했습니다.',
    });
  }
});

app.get('/api/outlets', (req, res) => {
  res.json({ outlets: getOutlets(), leanings: LEANING_META });
});

app.post('/api/outlets', (req, res) => {
  try {
    const saved = upsertOutlet(req.body || {});
    res.json({
      outlet: saved,
      outlets: getOutlets(),
      persisted: IS_VERCEL ? 'client' : 'server',
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/outlets/:oid', (req, res) => {
  try {
    const saved = upsertOutlet({ ...(req.body || {}), oid: req.params.oid });
    res.json({
      outlet: saved,
      outlets: getOutlets(),
      persisted: IS_VERCEL ? 'client' : 'server',
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/outlets/:oid', (req, res) => {
  try {
    const outlets = deleteCustomOutlet(req.params.oid);
    res.json({ outlets, persisted: IS_VERCEL ? 'client' : 'server' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/outlets/reset', (req, res) => {
  res.json({ outlets: resetOutlets(), persisted: IS_VERCEL ? 'client' : 'server' });
});

app.get('/api/settings/api', (req, res) => {
  res.json(getMaskedApiStatus());
});

app.post('/api/settings/api', (req, res) => {
  try {
    const { clientId = '', clientSecret = '' } = req.body || {};
    if ((clientId && !clientSecret) || (!clientId && clientSecret)) {
      return res.status(400).json({
        error: 'Client ID와 Client Secret을 모두 입력하거나, 둘 다 비워 기본 검색 모드로 전환해 주세요.',
      });
    }
    const status = saveApiCredentials({ clientId, clientSecret });
    return res.json(status);
  } catch (err) {
    return res.status(err.status || 400).json({
      error: err.message || 'API 설정을 저장하지 못했습니다.',
    });
  }
});

app.use((req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`뉴스 시선 비교 서버 실행 중: http://localhost:${PORT}`);
  });
}

module.exports = app;
