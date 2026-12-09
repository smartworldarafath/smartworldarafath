const fs = require('fs');
const path = require('path');

const OWNER = 'smartworldarafath';
const TOKEN = process.env.TRAFFIC_PAT || process.env.GITHUB_TOKEN || '';

const rootDir = path.join(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const visitsDir = path.join(rootDir, 'assets', 'visits');
const statePath = path.join(dataDir, 'repo-visits.json');

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(visitsDir, { recursive: true });

async function ghGet(endpoint) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'smartworldarafath-visit-tracker',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }
  const res = await fetch(`https://api.github.com${endpoint}`, { headers });
  if (!res.ok) {
    return { ok: false, status: res.status, data: null };
  }
  return { ok: true, status: res.status, data: await res.json() };
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function renderVisitsBadgeSvg(count) {
  const label = 'VISITS';
  const value = formatNumber(count);

  const leftW = 68;
  const rightW = Math.max(46, Math.round(value.length * 8.6 + 22));
  const totalW = leftW + rightW;
  const h = 28;
  const leftCenter = (leftW / 2) * 10;
  const rightCenter = (leftW + rightW / 2) * 10;
  const labelLen = (leftW - 22) * 10;
  const valueLen = (rightW - 20) * 10;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${h}" role="img" aria-label="Visits: ${value}">
  <title>Visits: ${value}</title>
  <g shape-rendering="crispEdges">
    <rect width="${leftW}" height="${h}" fill="#555"/>
    <rect x="${leftW}" width="${rightW}" height="${h}" fill="#8b5cf6"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="100">
    <text transform="scale(.1)" x="${leftCenter}" y="175" textLength="${labelLen}" fill="#fff">${label}</text>
    <text transform="scale(.1)" x="${rightCenter}" y="175" textLength="${valueLen}" fill="#fff" font-weight="bold">${value}</text>
  </g>
</svg>
`;
}

async function getTotalDownloads(repo) {
  let total = 0;
  for (let page = 1; page <= 5; page++) {
    const res = await ghGet(`/repos/${OWNER}/${repo}/releases?per_page=100&page=${page}`);
    if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) break;
    for (const rel of res.data) {
      for (const asset of rel.assets || []) {
        total += Number(asset.download_count || 0);
      }
    }
    if (res.data.length < 100) break;
  }
  return total;
}

async function main() {
  if (!TOKEN) {
    console.error('No TRAFFIC_PAT or GITHUB_TOKEN set.');
    process.exit(1);
  }

  let state = {};
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  }

  const reposRes = await ghGet(`/users/${OWNER}/repos?type=owner&per_page=100`);
  if (!reposRes.ok || !Array.isArray(reposRes.data)) {
    console.error('Failed to list repos:', reposRes.status);
    process.exit(1);
  }

  const targetRepos = reposRes.data
    .filter((r) => !r.fork && !r.archived && !r.private && r.name !== OWNER)
    .map((r) => r.name)
    .sort();

  let updatedCount = 0;
  let forbiddenCount = 0;

  for (const repo of targetRepos) {
    const prev = state[repo] || { base_downloads: null, daily_views: {}, total_visits: 0 };

    // Seed base_downloads once for any newly discovered repo
    if (prev.base_downloads === null || prev.base_downloads === undefined) {
      prev.base_downloads = await getTotalDownloads(repo);
    }

    // Fetch 14-day daily traffic views (requires TRAFFIC_PAT with repo read permission)
    const viewsRes = await ghGet(`/repos/${OWNER}/${repo}/traffic/views`);
    if (viewsRes.ok && viewsRes.data && Array.isArray(viewsRes.data.views)) {
      for (const entry of viewsRes.data.views) {
        const day = String(entry.timestamp || '').slice(0, 10);
        const cnt = Number(entry.count || 0);
        if (day) {
          prev.daily_views[day] = Math.max(Number(prev.daily_views[day] || 0), cnt);
        }
      }
    } else if (viewsRes.status === 403) {
      forbiddenCount++;
    }

    const trackedViews = Object.values(prev.daily_views).reduce((a, b) => a + Number(b || 0), 0);
    const newTotal = Number(prev.base_downloads || 0) + trackedViews;
    if (newTotal !== prev.total_visits) {
      updatedCount++;
    }
    prev.total_visits = newTotal;
    prev.updated_at = new Date().toISOString();
    state[repo] = prev;

    const svgPath = path.join(visitsDir, `${repo}.svg`);
    fs.writeFileSync(svgPath, renderVisitsBadgeSvg(newTotal), 'utf8');
  }

  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(`Processed ${targetRepos.length} repos. Changed: ${updatedCount}. 403 traffic responses: ${forbiddenCount}.`);
  if (forbiddenCount === targetRepos.length && targetRepos.length > 0) {
    console.warn('WARNING: All traffic requests returned 403. Ensure TRAFFIC_PAT secret is configured with repo scope.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
