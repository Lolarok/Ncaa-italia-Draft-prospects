import { User } from 'firebase/auth';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { AppRoute } from './seo';

export const ADMIN_EMAIL = 'darioskerletic@gmail.com';

const SESSION_KEY = 'hoopscope_visit_sid_v1';
const SEEN_PATHS_KEY = 'hoopscope_visit_seen_v1';

export type VisitDevice = 'mobile' | 'tablet' | 'desktop';

export interface SiteVisitRecord {
  id: string;
  sessionId: string;
  dayKey: string;
  path: string;
  route: Exclude<AppRoute, 'traffic'>;
  playerId?: string;
  playerName?: string;
  referrerHost?: string;
  device: VisitDevice;
  isSignedIn: boolean;
  createdAt: Date | null;
}

export function isAdminUser(user: User | null): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  return user.email.trim().toLowerCase() === ADMIN_EMAIL;
}

export function getRomeDayKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const sid = `hs_${rand}`.slice(0, 48);
    sessionStorage.setItem(SESSION_KEY, sid);
    return sid;
  } catch {
    return `hs_${Date.now().toString(36)}`;
  }
}

function wasPathSeenThisSession(path: string): boolean {
  try {
    const raw = sessionStorage.getItem(SEEN_PATHS_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list) && list.includes(path)) return true;
    const updated = [...(Array.isArray(list) ? list : []), path].slice(-80);
    sessionStorage.setItem(SEEN_PATHS_KEY, JSON.stringify(updated));
    return false;
  } catch {
    return false;
  }
}

function detectDevice(): VisitDevice {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth;
  if (w < 768) return 'mobile';
  if (w < 1024) return 'tablet';
  return 'desktop';
}

function getExternalReferrerHost(): string {
  if (typeof document === 'undefined' || !document.referrer) return 'direct';
  try {
    const refUrl = new URL(document.referrer);
    if (typeof window !== 'undefined' && refUrl.hostname === window.location.hostname) {
      return 'direct';
    }
    const host = refUrl.hostname.replace(/^www\./, '').trim().slice(0, 120);
    return host || 'direct';
  } catch {
    return 'direct';
  }
}

function isLikelyBot(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.webdriver) return true;
  const ua = navigator.userAgent || '';
  return /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime/i.test(ua);
}

export async function recordSiteVisit(input: {
  route: AppRoute;
  path: string;
  playerId?: string;
  playerName?: string;
  isSignedIn: boolean;
  isAdmin: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  if (input.isAdmin || input.route === 'traffic') return;
  if (isLikelyBot()) return;

  const cleanPath = (input.path || '/').replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 160) || '/';
  if (!/^\/[a-zA-Z0-9/_-]*$/.test(cleanPath)) return;

  if (wasPathSeenThisSession(cleanPath)) return;

  const dayKey = getRomeDayKey();
  if (!/^20[2-9][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(dayKey)) return;

  const sessionId = getOrCreateSessionId();
  const referrerHost = getExternalReferrerHost();

  const payload: Record<string, unknown> = {
    sessionId,
    dayKey,
    path: cleanPath,
    route: input.route,
    device: detectDevice(),
    isSignedIn: Boolean(input.isSignedIn),
    referrerHost,
    createdAt: serverTimestamp(),
  };

  if (input.playerId && /^[a-zA-Z0-9_-]{2,128}$/.test(input.playerId)) {
    payload.playerId = input.playerId;
  }
  const cleanName = (input.playerName || '').trim().slice(0, 100);
  if (cleanName.length >= 1) {
    payload.playerName = cleanName;
  }

  try {
    await addDoc(collection(db, 'site_visits'), payload);
  } catch {
    // Non-blocking analytics tracking
  }
}
