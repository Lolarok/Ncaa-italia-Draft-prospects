import type { PlayerProfile } from '../types/basketball';

export type AppRoute =
  | 'watchlist'
  | 'schedule'
  | 'leaderboard'
  | 'bigboard'
  | 'feed'
  | 'compare'
  | 'api-search'
  | 'dossier'
  | 'traffic';

export interface ParsedRoute {
  route: AppRoute;
  playerId?: string;
  compareAId?: string;
  compareBId?: string;
  isCanonical: boolean;
}

export interface SeoMetadata {
  title: string;
  description: string;
  canonicalPath: string;
  ogType: 'website' | 'profile';
  noIndex?: boolean;
  jsonLd: Record<string, unknown>;
}

export const STATIC_ROUTE_PATHS: Record<Exclude<AppRoute, 'dossier'>, string> = {
  watchlist: '/',
  schedule: '/calendario',
  leaderboard: '/classifiche',
  bigboard: '/big-board',
  feed: '/feed-scouting',
  compare: '/confronto',
  'api-search': '/cerca-api',
  traffic: '/traffico',
};

const PATH_TO_STATIC_ROUTE: Record<string, Exclude<AppRoute, 'dossier'>> = {
  '/': 'watchlist',
  '/watchlist': 'watchlist',
  '/calendario': 'schedule',
  '/classifiche': 'leaderboard',
  '/leaderboard': 'leaderboard',
  '/big-board': 'bigboard',
  '/feed-scouting': 'feed',
  '/confronto': 'compare',
  '/cerca-api': 'api-search',
  '/traffico': 'traffic',
};

export function buildPlayerPath(playerId: string): string {
  return `/giocatori/${encodeURIComponent(playerId)}`;
}

export function buildComparePath(playerAId?: string, playerBId?: string): string {
  if (playerAId && playerBId) {
    return `/confronto/${encodeURIComponent(playerAId)}-vs-${encodeURIComponent(playerBId)}`;
  }
  return '/confronto';
}

export function buildRoutePath(
  route: AppRoute,
  opts?: { playerId?: string; compareAId?: string; compareBId?: string }
): string {
  if (route === 'dossier' && opts?.playerId) {
    return buildPlayerPath(opts.playerId);
  }
  if (route === 'compare' && opts?.compareAId && opts?.compareBId) {
    return buildComparePath(opts.compareAId, opts.compareBId);
  }
  if (route === 'dossier') return '/';
  return STATIC_ROUTE_PATHS[route];
}

export function parseAppPath(pathname: string, knownPlayerIds?: Set<string>): ParsedRoute {
  const cleanPath =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.replace(/\/+$/, '') : pathname || '/';

  const staticHit = PATH_TO_STATIC_ROUTE[cleanPath.toLowerCase()];
  if (staticHit) {
    return {
      route: staticHit,
      isCanonical: cleanPath === STATIC_ROUTE_PATHS[staticHit],
    };
  }

  // Player dossier route: /giocatori/:playerId
  const playerMatch = cleanPath.match(/^\/giocatori\/([^/]+)$/i);
  if (playerMatch) {
    let playerId = '';
    try {
      playerId = decodeURIComponent(playerMatch[1]).trim();
    } catch {
      playerId = playerMatch[1].trim();
    }
    if (playerId && (!knownPlayerIds || knownPlayerIds.has(playerId))) {
      return {
        route: 'dossier',
        playerId,
        isCanonical: cleanPath === buildPlayerPath(playerId),
      };
    }
    // Keep playerId so client custom Firestore players can resolve once loaded
    if (playerId && /^[a-zA-Z0-9_-]{2,128}$/.test(playerId)) {
      return {
        route: 'dossier',
        playerId,
        isCanonical: true,
      };
    }
  }

  // Compare pair route: /confronto/:a-vs-:b
  const compareMatch = cleanPath.match(/^\/confronto\/([a-zA-Z0-9_-]+)-vs-([a-zA-Z0-9_-]+)$/i);
  if (compareMatch) {
    const a = compareMatch[1];
    const b = compareMatch[2];
    return {
      route: 'compare',
      compareAId: a,
      compareBId: b,
      isCanonical: cleanPath === buildComparePath(a, b),
    };
  }

  return {
    route: 'watchlist',
    isCanonical: false,
  };
}

export function isPlainLeftClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

export function buildSeoMetadata(
  parsed: ParsedRoute,
  origin: string,
  players: PlayerProfile[]
): SeoMetadata {
  const base = normalizeOrigin(origin);
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const totalCount = players.length;
  const italianCount = players.filter((p) => p.isItalian).length;

  const webAppNode = {
    '@type': 'WebApplication',
    name: 'HoopScope NCAA',
    url: `${base}/`,
    applicationCategory: 'SportsApplication',
    operatingSystem: 'All',
    inLanguage: 'it',
    description: `Piattaforma di scouting e analytics avanzate NCAA Division I 2026–27 con ${totalCount} profili (${italianCount} italiani D1 e prospetti NBA Draft 2027), mappe di tiro xFG%, DNA 5-Assi e calendario ora italiana.`,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'EUR',
    },
  };

  if (parsed.route === 'dossier' && parsed.playerId) {
    const player = playerMap.get(parsed.playerId);
    if (player) {
      const canonicalPath = buildPlayerPath(player.id);
      const roleTag = player.isItalian
        ? 'Giocatore italiano NCAA D1'
        : player.draftRank
          ? `Prospetto NBA Draft 2027 (#${player.draftRank})`
          : 'Prospetto NCAA Division I';
      const title = `${player.name} (${player.team}) — Statistiche NCAA, xFG% & Scouting | HoopScope`;
      const description = `${roleTag} a ${player.team} (${player.conference}). Stagione 2026–27: ${player.pts.toFixed(1)} PTS, ${player.reb.toFixed(1)} REB, ${player.ast.toFixed(1)} AST, TS% ${player.tsPct.toFixed(1)}%, Shot Chart xFG% e DNA 5-Assi.`;

      return {
        title,
        description,
        canonicalPath,
        ogType: 'profile',
        jsonLd: {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Person',
              name: player.name,
              description,
              url: `${base}${canonicalPath}`,
              jobTitle: `NCAA Division I Basketball Player (${player.roleLabel})`,
              height: player.height,
              ...(player.isItalian ? { nationality: 'Italy' } : {}),
              memberOf: {
                '@type': 'SportsTeam',
                name: player.team,
                sport: 'Basketball',
              },
            },
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Watchlist NCAA', item: `${base}/` },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: player.name,
                  item: `${base}${canonicalPath}`,
                },
              ],
            },
          ],
        },
      };
    }
  }

  if (parsed.route === 'compare') {
    const pA = parsed.compareAId ? playerMap.get(parsed.compareAId) : undefined;
    const pB = parsed.compareBId ? playerMap.get(parsed.compareBId) : undefined;
    if (pA && pB) {
      const canonicalPath = buildComparePath(pA.id, pB.id);
      return {
        title: `${pA.name} vs ${pB.name} — Confronto 1v1 NCAA | HoopScope`,
        description: `Confronto 1v1 NCAA 2026–27 tra ${pA.name} (${pA.team}) e ${pB.name} (${pB.team}): Radar DNA 5-Assi, xFG%, TS%, BPM, On/Off e archetipi tattici.`,
        canonicalPath,
        ogType: 'website',
        jsonLd: {
          '@context': 'https://schema.org',
          '@graph': [
            webAppNode,
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
                { '@type': 'ListItem', position: 2, name: 'Confronto 1v1', item: `${base}/confronto` },
                {
                  '@type': 'ListItem',
                  position: 3,
                  name: `${pA.name} vs ${pB.name}`,
                  item: `${base}${canonicalPath}`,
                },
              ],
            },
          ],
        },
      };
    }

    return {
      title: 'Confronto 1v1 Prospetti NCAA & Radar DNA 5-Assi | HoopScope',
      description:
        'Confronta testa a testa due giocatori NCAA Division I su Radar DNA 5-Assi, Shot Quality xFG%, percentili, BPM e split On/Off.',
      canonicalPath: '/confronto',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [webAppNode],
      },
    };
  }

  if (parsed.route === 'schedule') {
    return {
      title: 'Calendario NCAA Ora Italiana (CET) & Recap Notturno | HoopScope',
      description:
        'Orari italiani (CET), risultati live e boxscore notturni degli italiani in NCAA Division I e dei prospetti NBA Draft 2027.',
      canonicalPath: '/calendario',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          webAppNode,
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
              { '@type': 'ListItem', position: 2, name: 'Calendario & Recap', item: `${base}/calendario` },
            ],
          },
        ],
      },
    };
  }

  if (parsed.route === 'leaderboard') {
    const topPlayers = [...players]
      .sort((a, b) => b.bpm - a.bpm)
      .slice(0, 15)
      .map((p, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: `${p.name} (${p.team})`,
        url: `${base}${buildPlayerPath(p.id)}`,
      }));

    return {
      title: 'Classifiche Percentili & Scatter 2D NCAA 2026–27 | HoopScope',
      description:
        'Esplora classifiche percentili e Scatter Plot 2D per PTS, TS%, BPM, Net On/Off e difesa sui migliori prospetti NCAA Division I e italiani.',
      canonicalPath: '/classifiche',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          webAppNode,
          {
            '@type': 'ItemList',
            name: 'Top Prospetti NCAA per BPM — HoopScope 2026–27',
            itemListElement: topPlayers,
          },
        ],
      },
    };
  }

  if (parsed.route === 'bigboard') {
    return {
      title: 'Big Board NBA Draft 2027 & Tier Italiani NCAA | HoopScope',
      description:
        'Crea, salva e condividi la tua Big Board a 5 tier per il Draft NBA 2027 e per il ranking dei giocatori italiani in NCAA Division I.',
      canonicalPath: '/big-board',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [webAppNode],
      },
    };
  }

  if (parsed.route === 'feed') {
    return {
      title: 'Feed Scouting & Sala Video NCAA | HoopScope',
      description:
        'Leggi gli ultimi report di scouting, valutazioni Draft e clip video condivise dalla community sui prospetti NCAA Division I.',
      canonicalPath: '/feed-scouting',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [webAppNode],
      },
    };
  }

  if (parsed.route === 'api-search') {
    return {
      title: 'Ricerca Live Giocatori NCAA Division I (ESPN) | HoopScope',
      description:
        'Cerca qualsiasi giocatore attivo in NCAA Division I tramite API ESPN live e aggiungilo alla watchlist di scouting condivisa.',
      canonicalPath: '/cerca-api',
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [webAppNode],
      },
    };
  }

  if (parsed.route === 'traffic') {
    return {
      title: 'Traffico & Visite (Area Riservata) | HoopScope NCAA',
      description: 'Statistiche di accesso riservate all’amministratore di HoopScope NCAA.',
      canonicalPath: '/traffico',
      ogType: 'website',
      noIndex: true,
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [webAppNode],
      },
    };
  }

  // Default Home / Watchlist
  return {
    title: 'HoopScope NCAA — Scouting & Analytics Avanzate 2026–27',
    description: `Scouting NCAA Division I 2026–27 per ${italianCount} giocatori italiani e prospetti NBA Draft 2027: percentili, Shot Chart xFG%, DNA 5-Assi e calendario CET.`,
    canonicalPath: '/',
    ogType: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        webAppNode,
        {
          '@type': 'ItemList',
          name: 'Watchlist Prospetti NCAA 2026–27',
          numberOfItems: totalCount,
          itemListElement: players.slice(0, 20).map((p, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            name: `${p.name} (${p.team})`,
            url: `${base}${buildPlayerPath(p.id)}`,
          })),
        },
      ],
    },
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderSeoHeadTags(seo: SeoMetadata, origin: string): string {
  const base = normalizeOrigin(origin);
  const canonicalUrl = `${base}${seo.canonicalPath}`;
  const safeJsonLd = JSON.stringify(seo.jsonLd).replace(/</g, '\\u003c');

  return [
    `<title>${escapeHtml(seo.title)}</title>`,
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
    ...(seo.noIndex ? [`<meta name="robots" content="noindex, nofollow" />`] : []),
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="HoopScope NCAA" />`,
    `<meta property="og:locale" content="it_IT" />`,
    `<meta property="og:type" content="${seo.ogType}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(seo.description)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />`,
    `<script id="hoopscope-jsonld" type="application/ld+json">${safeJsonLd}</script>`,
  ].join('\n    ');
}

export function applyClientSeo(seo: SeoMetadata, origin: string): void {
  if (typeof document === 'undefined') return;
  const base = normalizeOrigin(origin);
  const canonicalUrl = `${base}${seo.canonicalPath}`;

  document.title = seo.title;

  const setMeta = (attr: 'name' | 'property', key: string, content: string) => {
    let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute('content', content);
  };

  setMeta('name', 'description', seo.description);
  const robotsEl = document.head.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
  if (seo.noIndex) {
    setMeta('name', 'robots', 'noindex, nofollow');
  } else if (robotsEl) {
    robotsEl.remove();
  }
  setMeta('property', 'og:site_name', 'HoopScope NCAA');
  setMeta('property', 'og:locale', 'it_IT');
  setMeta('property', 'og:type', seo.ogType);
  setMeta('property', 'og:url', canonicalUrl);
  setMeta('property', 'og:title', seo.title);
  setMeta('property', 'og:description', seo.description);
  setMeta('name', 'twitter:card', 'summary_large_image');
  setMeta('name', 'twitter:title', seo.title);
  setMeta('name', 'twitter:description', seo.description);

  let canonical = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }
  canonical.setAttribute('href', canonicalUrl);

  let ldScript = document.getElementById('hoopscope-jsonld') as HTMLScriptElement | null;
  if (!ldScript) {
    ldScript = document.createElement('script');
    ldScript.id = 'hoopscope-jsonld';
    ldScript.type = 'application/ld+json';
    document.head.appendChild(ldScript);
  }
  ldScript.textContent = JSON.stringify(seo.jsonLd);
}

export function buildSitemapXml(origin: string, players: PlayerProfile[]): string {
  const base = normalizeOrigin(origin);
  const today = new Date().toISOString().slice(0, 10);

  const staticEntries: Array<{ path: string; changefreq: string; priority: string }> = [
    { path: '/', changefreq: 'daily', priority: '1.0' },
    { path: '/calendario', changefreq: 'hourly', priority: '0.9' },
    { path: '/classifiche', changefreq: 'daily', priority: '0.9' },
    { path: '/big-board', changefreq: 'daily', priority: '0.8' },
    { path: '/feed-scouting', changefreq: 'daily', priority: '0.8' },
    { path: '/confronto', changefreq: 'weekly', priority: '0.8' },
    { path: '/cerca-api', changefreq: 'weekly', priority: '0.7' },
  ];

  const playerEntries = players.map((p) => ({
    path: buildPlayerPath(p.id),
    changefreq: 'daily',
    priority: p.isItalian || (p.draftRank && p.draftRank <= 20) ? '0.85' : '0.75',
  }));

  const urls = [...staticEntries, ...playerEntries]
    .map(
      (entry) =>
        `  <url>\n    <loc>${escapeHtml(`${base}${entry.path}`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
