import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { PlayerProfile } from '../types/basketball';
import { buildPlayerPath, isPlainLeftClick } from '../utils/seo';
import { ADMIN_EMAIL, getRomeDayKey, isAdminUser, SiteVisitRecord } from '../utils/traffic';
import { Lock, LogIn, RefreshCw, Trash2 } from 'lucide-react';

interface TrafficStatsViewProps {
  user: User | null;
  players: PlayerProfile[];
  onSignIn: () => void;
  onSelectPlayer: (playerId: string) => void;
  onBackHome: () => void;
  onNotify: (msg: string) => void;
}

type PeriodFilter = 'today' | '7d' | '30d' | 'all';

const ROUTE_LABELS: Record<SiteVisitRecord['route'], string> = {
  watchlist: 'Watchlist & Dati',
  schedule: 'Calendario & Recap',
  leaderboard: 'Leaderboard & Scatter',
  bigboard: 'Big Board & Tier',
  feed: 'Feed Scouting',
  compare: 'Confronto 1v1',
  'api-search': 'Ricerca API',
  dossier: 'Schede Giocatori',
};

function getDayKeyOffset(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86400 * 1000);
  return getRomeDayKey(d);
}

function formatDayShort(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length !== 3) return dayKey;
  return `${parts[2]}/${parts[1]}`;
}

export const TrafficStatsView: React.FC<TrafficStatsViewProps> = ({
  user,
  players,
  onSignIn,
  onSelectPlayer,
  onBackHome,
  onNotify,
}) => {
  const adminAuthorized = isAdminUser(user);
  const [visits, setVisits] = useState<SiteVisitRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>('30d');
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const playerLookup = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  useEffect(() => {
    if (!adminAuthorized) {
      setVisits([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const path = 'site_visits';
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(1500));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: SiteVisitRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const ts = data.createdAt instanceof Timestamp ? data.createdAt.toDate() : null;
          return {
            id: d.id,
            sessionId: String(data.sessionId || ''),
            dayKey: String(data.dayKey || ''),
            path: String(data.path || '/'),
            route: (data.route || 'watchlist') as SiteVisitRecord['route'],
            playerId: typeof data.playerId === 'string' ? data.playerId : undefined,
            playerName: typeof data.playerName === 'string' ? data.playerName : undefined,
            referrerHost: typeof data.referrerHost === 'string' ? data.referrerHost : 'direct',
            device: (['mobile', 'tablet', 'desktop'].includes(data.device)
              ? data.device
              : 'desktop') as SiteVisitRecord['device'],
            isSignedIn: Boolean(data.isSignedIn),
            createdAt: ts,
          };
        });
        setVisits(rows);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );

    return () => unsub();
  }, [adminAuthorized, reloadTick]);

  const todayKey = useMemo(() => getRomeDayKey(), []);
  const minDayKey = useMemo(() => {
    if (period === 'today') return todayKey;
    if (period === '7d') return getDayKeyOffset(6);
    if (period === '30d') return getDayKeyOffset(29);
    return '0000-00-00';
  }, [period, todayKey]);

  const filteredVisits = useMemo(() => {
    if (period === 'all') return visits;
    return visits.filter((v) => v.dayKey >= minDayKey);
  }, [visits, period, minDayKey]);

  const summary = useMemo(() => {
    const sessions = new Set<string>();
    const todaySessions = new Set<string>();
    let todayViews = 0;
    let dossierViews = 0;
    let signedInViews = 0;

    const byDay = new Map<string, { views: number; sessions: Set<string> }>();
    const byPlayer = new Map<
      string,
      { playerId: string; name: string; views: number; sessions: Set<string> }
    >();
    const byRoute = new Map<SiteVisitRecord['route'], number>();
    const byReferrer = new Map<string, number>();
    const byDevice = { desktop: 0, mobile: 0, tablet: 0 };

    for (const v of filteredVisits) {
      sessions.add(v.sessionId);
      if (v.dayKey === todayKey) {
        todayViews += 1;
        todaySessions.add(v.sessionId);
      }
      if (v.route === 'dossier') dossierViews += 1;
      if (v.isSignedIn) signedInViews += 1;
      byDevice[v.device] += 1;

      const dayBucket = byDay.get(v.dayKey) || { views: 0, sessions: new Set<string>() };
      dayBucket.views += 1;
      dayBucket.sessions.add(v.sessionId);
      byDay.set(v.dayKey, dayBucket);

      byRoute.set(v.route, (byRoute.get(v.route) || 0) + 1);

      const refKey = v.referrerHost && v.referrerHost !== 'direct' ? v.referrerHost : 'Diretto';
      byReferrer.set(refKey, (byReferrer.get(refKey) || 0) + 1);

      if (v.playerId) {
        const existing = byPlayer.get(v.playerId) || {
          playerId: v.playerId,
          name: playerLookup.get(v.playerId)?.name || v.playerName || v.playerId,
          views: 0,
          sessions: new Set<string>(),
        };
        existing.views += 1;
        existing.sessions.add(v.sessionId);
        byPlayer.set(v.playerId, existing);
      }
    }

    // Build chronological daily timeline (last 14 days when >= 7d or all loaded days)
    const timelineDays: Array<{ dayKey: string; views: number; uniqueSessions: number }> = [];
    if (period === '7d' || period === '30d') {
      const span = period === '7d' ? 7 : 14;
      for (let i = span - 1; i >= 0; i--) {
        const dk = getDayKeyOffset(i);
        const entry = byDay.get(dk);
        timelineDays.push({
          dayKey: dk,
          views: entry?.views || 0,
          uniqueSessions: entry?.sessions.size || 0,
        });
      }
    } else {
      const keys = Array.from(byDay.keys()).sort();
      const tail = keys.slice(-14);
      for (const dk of tail) {
        const entry = byDay.get(dk)!;
        timelineDays.push({
          dayKey: dk,
          views: entry.views,
          uniqueSessions: entry.sessions.size,
        });
      }
      if (timelineDays.length === 0) {
        timelineDays.push({ dayKey: todayKey, views: 0, uniqueSessions: 0 });
      }
    }

    const topPlayers = Array.from(byPlayer.values())
      .map((item) => ({
        playerId: item.playerId,
        name: item.name,
        views: item.views,
        uniqueSessions: item.sessions.size,
      }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 12);

    const topRoutes = Array.from(byRoute.entries())
      .map(([route, count]) => ({
        route,
        label: ROUTE_LABELS[route] || route,
        count,
      }))
      .sort((a, b) => b.count - a.count);

    const topReferrers = Array.from(byReferrer.entries())
      .map(([host, count]) => ({ host, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    return {
      totalViews: filteredVisits.length,
      uniqueSessions: sessions.size,
      todayViews,
      todaySessions: todaySessions.size,
      dossierViews,
      dossierPct: filteredVisits.length > 0 ? (dossierViews / filteredVisits.length) * 100 : 0,
      signedInViews,
      guestViews: filteredVisits.length - signedInViews,
      timelineDays,
      topPlayers,
      topRoutes,
      topReferrers,
      byDevice,
    };
  }, [filteredVisits, period, playerLookup, todayKey]);

  async function handleClearAllVisits() {
    if (!adminAuthorized || visits.length === 0) return;
    setClearing(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < visits.length; i += chunkSize) {
        const batch = writeBatch(db);
        const chunk = visits.slice(i, i + chunkSize);
        for (const v of chunk) {
          batch.delete(doc(db, 'site_visits', v.id));
        }
        await batch.commit();
      }
      setConfirmClear(false);
      onNotify('Storico visite azzerato.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'site_visits');
    } finally {
      setClearing(false);
    }
  }

  // Strict client-side guard for non-admin users (backed by Firestore rules)
  if (!adminAuthorized) {
    return (
      <div className="bg-[#121822] border border-white/8 rounded-xl p-8 max-w-xl mx-auto text-center space-y-4">
        <div className="w-11 h-11 rounded-xl bg-[#0A0E14] border border-white/10 flex items-center justify-center mx-auto text-orange-400">
          <Lock className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-bold tracking-wide text-white">
            Area Riservata — Traffico & Visite
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            Questa pagina mostra le statistiche di accesso dell’app ed è accessibile esclusivamente
            all’account amministratore ({ADMIN_EMAIL}).
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          {!user ? (
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F97316] hover:bg-[#EA580C] text-white rounded-lg transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              Accedi con Google
            </button>
          ) : (
            <a
              href="/"
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#192231] hover:bg-[#233146] text-slate-100 border border-white/10 rounded-lg transition-colors"
            >
              Torna alla Watchlist
            </a>
          )}
        </div>
      </div>
    );
  }

  const maxDailyViews = Math.max(1, ...summary.timelineDays.map((d) => d.views));
  const hoveredTimeline = hoveredDay
    ? summary.timelineDays.find((d) => d.dayKey === hoveredDay)
    : null;

  return (
    <div className="space-y-6">
      {/* Header + Controls */}
      <div className="bg-[#121822] border border-white/8 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-wide text-white">
              Traffico & Visite App
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Pannello privato visibile solo a {ADMIN_EMAIL} · Le tue navigazioni e i bot sono esclusi automaticamente
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-[#0A0E14] p-1 rounded-lg border border-white/8">
              {(
                [
                  { id: 'today', label: 'Oggi' },
                  { id: '7d', label: '7 giorni' },
                  { id: '30d', label: '30 giorni' },
                  { id: 'all', label: 'Tutto' },
                ] as Array<{ id: PeriodFilter; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriod(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    period === opt.id
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0A0E14] hover:bg-[#192231] text-slate-200 border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#F97316]' : ''}`} />
              Aggiorna
            </button>

            {visits.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0A0E14] hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Azzera
              </button>
            )}

            {confirmClear && (
              <div className="inline-flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/35 rounded-lg px-2.5 py-1">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClearAllVisits()}
                  className="text-xs font-semibold text-rose-300 hover:text-rose-200 px-1.5 py-0.5 whitespace-nowrap"
                >
                  {clearing ? 'Eliminazione...' : 'Conferma azzeramento'}
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                  className="text-xs text-slate-400 hover:text-white px-1.5 py-0.5"
                >
                  Annulla
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 4 KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#0A0E14] border border-white/8 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Visualizzazioni Pagina</div>
            <div className="mt-1 flex items-baseline justify-between font-mono-tabular">
              <span className="text-2xl font-bold text-white">{summary.totalViews}</span>
              <span className="text-[11px] text-slate-500">
                {summary.guestViews} ospiti · {summary.signedInViews} Google
              </span>
            </div>
          </div>

          <div className="bg-[#0A0E14] border border-white/8 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Sessioni Uniche</div>
            <div className="mt-1 flex items-baseline justify-between font-mono-tabular">
              <span className="text-2xl font-bold text-sky-400">{summary.uniqueSessions}</span>
              <span className="text-[11px] text-slate-500">
                {summary.uniqueSessions > 0
                  ? `${(summary.totalViews / summary.uniqueSessions).toFixed(1)} pag/sess`
                  : '—'}
              </span>
            </div>
          </div>

          <div className="bg-[#0A0E14] border border-white/8 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Visite Oggi (CET)</div>
            <div className="mt-1 flex items-baseline justify-between font-mono-tabular">
              <span className="text-2xl font-bold text-emerald-400">{summary.todayViews}</span>
              <span className="text-[11px] text-slate-500">
                {summary.todaySessions} sessioni
              </span>
            </div>
          </div>

          <div className="bg-[#0A0E14] border border-white/8 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Schede Giocatore Aperte</div>
            <div className="mt-1 flex items-baseline justify-between font-mono-tabular">
              <span className="text-2xl font-bold text-orange-400">{summary.dossierViews}</span>
              <span className="text-[11px] text-slate-500">
                {summary.dossierPct.toFixed(0)}% del traffico
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Daily Trend Bar Chart */}
      <div className="bg-[#121822] border border-white/8 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Andamento Giornaliero (CET)</h2>
            <p className="text-xs text-slate-400">
              {hoveredTimeline
                ? `${formatDayShort(hoveredTimeline.dayKey)}: ${hoveredTimeline.views} visualizzazioni · ${hoveredTimeline.uniqueSessions} sessioni uniche`
                : 'Passa su una barra per vedere il dettaglio del giorno'}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F97316]" /> Visualizzazioni
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" /> Sessioni uniche
            </span>
          </div>
        </div>

        <div className="grid grid-cols-7 sm:grid-cols-14 gap-2 items-end h-40 pt-4 border-t border-white/8">
          {summary.timelineDays.map((day) => {
            const viewH = Math.max(4, Math.round((day.views / maxDailyViews) * 100));
            const sessH = Math.max(
              day.uniqueSessions > 0 ? 4 : 0,
              Math.round((day.uniqueSessions / maxDailyViews) * 100)
            );
            const isHovered = hoveredDay === day.dayKey;

            return (
              <div
                key={day.dayKey}
                onMouseEnter={() => setHoveredDay(day.dayKey)}
                onMouseLeave={() => setHoveredDay(null)}
                className="flex flex-col items-center gap-1.5 h-full justify-end group cursor-default"
              >
                <div className="w-full flex items-end justify-center gap-1 flex-1">
                  <div
                    className={`w-2.5 rounded-t transition-opacity ${
                      isHovered ? 'bg-orange-400' : 'bg-[#F97316]/80'
                    }`}
                    style={{ height: `${day.views > 0 ? viewH : 2}%` }}
                  />
                  {day.uniqueSessions > 0 && (
                    <div
                      className={`w-2 rounded-t transition-opacity ${
                        isHovered ? 'bg-sky-300' : 'bg-sky-400/75'
                      }`}
                      style={{ height: `${sessH}%` }}
                    />
                  )}
                </div>
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  {formatDayShort(day.dayKey)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2-Column Breakdown: Top Players + Routes/Referrers/Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Top Viewed Players */}
        <div className="lg:col-span-6 bg-[#121822] border border-white/8 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-white/8 pb-3">
            <h2 className="text-sm font-semibold text-white">Giocatori Più Visitati</h2>
            <span className="text-xs text-slate-400 font-mono-tabular">
              {summary.topPlayers.length} schede
            </span>
          </div>

          {summary.topPlayers.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              Nessuna visita registrata sulle schede giocatore in questo periodo.
            </p>
          ) : (
            <div className="divide-y divide-white/6">
              {summary.topPlayers.map((item, idx) => {
                const pct =
                  summary.dossierViews > 0 ? Math.round((item.views / summary.dossierViews) * 100) : 0;
                return (
                  <div key={item.playerId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-xs font-mono-tabular text-slate-500 w-5">{idx + 1}</span>
                      <a
                        href={buildPlayerPath(item.playerId)}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          onSelectPlayer(item.playerId);
                        }}
                        className="text-xs font-semibold text-slate-100 hover:text-orange-400 transition-colors truncate"
                      >
                        {item.name}
                      </a>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono-tabular text-xs">
                      <span className="text-slate-400">{item.uniqueSessions} sess</span>
                      <span className="text-white font-semibold w-12 text-right">{item.views} vis</span>
                      <span className="text-orange-300 w-9 text-right">{pct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pages, Referrers & Devices */}
        <div className="lg:col-span-6 bg-[#121822] border border-white/8 rounded-xl p-5 space-y-5">
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-white border-b border-white/8 pb-3">
              Sezioni Più Visitate
            </h2>
            {summary.topRoutes.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">Nessun dato nel periodo selezionato.</p>
            ) : (
              <div className="space-y-2">
                {summary.topRoutes.map((r) => {
                  const pct = summary.totalViews > 0 ? (r.count / summary.totalViews) * 100 : 0;
                  return (
                    <div key={r.route} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-200">{r.label}</span>
                        <span className="font-mono-tabular text-slate-300">
                          {r.count} ({pct.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-1.5 bg-[#0A0E14] rounded-full overflow-hidden">
                        <div className="h-full bg-[#F97316]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/8">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-300">Provenienza</h3>
              {summary.topReferrers.length === 0 ? (
                <p className="text-xs text-slate-500">—</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {summary.topReferrers.map((ref) => (
                    <div key={ref.host} className="flex justify-between gap-2">
                      <span className="text-slate-400 truncate">{ref.host}</span>
                      <span className="font-mono-tabular text-white">{ref.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-300">Dispositivi</h3>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Desktop</span>
                  <span className="font-mono-tabular text-white">{summary.byDevice.desktop}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Mobile</span>
                  <span className="font-mono-tabular text-white">{summary.byDevice.mobile}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Tablet</span>
                  <span className="font-mono-tabular text-white">{summary.byDevice.tablet}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Latest Visits Log */}
      <div className="bg-[#121822] border border-white/8 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Ultime Visite Registrate</h2>
          <span className="text-xs text-slate-400 font-mono-tabular">
            Mostrate fino a 25 recenti
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-[#0E141E] text-slate-400">
                <th className="text-left py-2.5 px-4 font-medium">Data & Ora (CET)</th>
                <th className="text-left py-2.5 px-3 font-medium">Pagina / Giocatore</th>
                <th className="text-left py-2.5 px-3 font-medium">Provenienza</th>
                <th className="text-left py-2.5 px-3 font-medium">Dispositivo</th>
                <th className="text-right py-2.5 px-4 font-medium">Accesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {filteredVisits.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    Nessuna visita registrata finora per il periodo selezionato.
                  </td>
                </tr>
              ) : (
                filteredVisits.slice(0, 25).map((v) => {
                  const timeLabel = v.createdAt
                    ? v.createdAt.toLocaleString('it-IT', {
                        timeZone: 'Europe/Rome',
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : v.dayKey;
                  const targetLabel = v.playerName
                    ? `${v.playerName} (${v.path})`
                    : `${ROUTE_LABELS[v.route] || v.route} (${v.path})`;
                  return (
                    <tr key={v.id} className="hover:bg-white/4">
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                        {timeLabel}
                      </td>
                      <td className="py-2.5 px-3 text-slate-100 truncate max-w-[300px]">
                        {targetLabel}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">
                        {v.referrerHost && v.referrerHost !== 'direct' ? v.referrerHost : 'Diretto'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400 capitalize">{v.device}</td>
                      <td className="py-2.5 px-4 text-right text-slate-400">
                        {v.isSignedIn ? 'Utente Google' : 'Ospite'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
