export type StockOrientation = 'landscape' | 'portrait' | 'square';

export interface StockMediaItem {
  id: string;
  source: 'wikimedia' | 'nasa' | 'openverse' | 'pixabay' | 'pexels' | 'freesound';
  type: 'image' | 'audio' | 'video';
  title: string;
  altText: string;
  thumbUrl: string;
  mediaUrl: string;
  proxyThumbUrl: string;
  proxyMediaUrl: string;
  license: string;
  author: string;
  sourceUrl: string;
  width?: number;
  height?: number;
  durationSec?: number;
}

export interface StockKeyConfig {
  pixabayApiKey?: string;
  pexelsApiKey?: string;
  freesoundApiKey?: string;
}

export interface StockProviderDiagnostic {
  provider: 'pixabay' | 'pexels' | 'freesound' | 'openverse' | 'wikimedia' | 'nasa';
  configured: boolean;
  ok: boolean;
  status?: number;
  count: number;
  error?: string;
}

interface StockSearchResult {
  items: StockMediaItem[];
  ok: boolean;
  status?: number;
  error?: string;
}

const USER_AGENT = 'VoiceStudioAutomation/1.0 (https://voice-studio-three.vercel.app; moutther580@gmail.com)';
const MAX_PROXY_BYTES = 15 * 1024 * 1024;

const EXACT_ALLOWED_MEDIA_HOSTS = new Set([
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'images-assets.nasa.gov',
  'images-api.nasa.gov',
  'api.openverse.org',
  'cdn.openverse.org',
  'live.staticflickr.com',
  'cdn.pixabay.com',
  'pixabay.com',
  'i.vimeocdn.com',
  'images.pexels.com',
  'videos.pexels.com',
  'freesound.org',
  'cdn.freesound.org',
  'media.freesound.org',
  'archive.org',
]);

const ARCHIVE_SUBDOMAIN_RE = /^ia\d{6,9}\.us\.archive\.org$/;

const OPENVERSE_PER_MIN_LIMIT = 18;
const OPENVERSE_PER_DAY_LIMIT = 195;
const openverseMinuteWindow: number[] = [];
let openverseDayKey = '';
let openverseDayCount = 0;
const openverseAudioCache = new Map<
  string,
  { ts: number; result: { items: StockMediaItem[]; ok: boolean; status?: number } }
>();

function canCallOpenverseApi(): boolean {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (openverseDayKey !== today) {
    openverseDayKey = today;
    openverseDayCount = 0;
  }
  while (openverseMinuteWindow.length && now - openverseMinuteWindow[0] > 60_000) {
    openverseMinuteWindow.shift();
  }
  if (openverseMinuteWindow.length >= OPENVERSE_PER_MIN_LIMIT || openverseDayCount >= OPENVERSE_PER_DAY_LIMIT) {
    return false;
  }
  openverseMinuteWindow.push(now);
  openverseDayCount += 1;
  return true;
}

function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function simplifyQueryToKeywords(raw: string, maxWords = 2): string {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'into', 'from', 'about', 'that', 'this', 'in', 'of', 'on', 'to', 'a', 'an']);
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w));
  return (tokens.length ? tokens : raw.trim().split(/\s+/)).slice(0, maxWords).join(' ').trim();
}

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;

  // Reject pure numeric / IPv6 / IPv4 literals
  if (/^\d+$/.test(h) || h.includes(':')) return true;

  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
    return true; // Reject raw IPv4 addresses entirely
  }

  return false;
}

export function validateAllowedMediaUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrDisallowedHost(host)) return null;

  if (EXACT_ALLOWED_MEDIA_HOSTS.has(host) || ARCHIVE_SUBDOMAIN_RE.test(host)) {
    return parsed;
  }
  return null;
}

function makeProxyUrl(rawUrl: string): string {
  return `/api/media-proxy?url=${encodeURIComponent(rawUrl)}`;
}

function stripHtmlTags(raw: unknown): string {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function searchWikimediaImages(query: string, limit = 6): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number }> {
  try {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    url.searchParams.set('action', 'query');
    url.searchParams.set('generator', 'search');
    url.searchParams.set('gsrnamespace', '6');
    url.searchParams.set('gsrsearch', `${query} filetype:bitmap`);
    url.searchParams.set('gsrlimit', String(limit));
    url.searchParams.set('prop', 'imageinfo');
    url.searchParams.set('iiprop', 'url|extmetadata|mime|size');
    url.searchParams.set('iiurlwidth', '1280');
    url.searchParams.set('format', 'json');
    url.searchParams.set('origin', '*');

    const res = await fetchWithTimeout(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return { items: [], ok: false, status: res.status };
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              mime?: string;
              width?: number;
              height?: number;
              extmetadata?: {
                LicenseShortName?: { value?: string };
                Artist?: { value?: string };
                ImageDescription?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const pages = Object.values(data.query?.pages || {});
    const out: StockMediaItem[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const mime = (info.mime || '').toLowerCase();
      if (!mime.startsWith('image/') || mime.includes('svg')) continue;
      const mediaUrl = info.thumburl || info.url || '';
      if (!validateAllowedMediaUrl(mediaUrl)) continue;
      const licenseRaw = stripHtmlTags(info.extmetadata?.LicenseShortName?.value || 'Wikimedia Commons');
      // Only include permissive open licenses
      if (/non-free|fair use|copyrighted/i.test(licenseRaw)) continue;

      const cleanTitle = (p.title || 'Wikimedia image').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
      const desc = stripHtmlTags(info.extmetadata?.ImageDescription?.value || '').slice(0, 180);
      const author = stripHtmlTags(info.extmetadata?.Artist?.value || 'Wikimedia Commons contributor').slice(0, 80);

      out.push({
        id: `wm_${p.pageid || out.length}`,
        source: 'wikimedia',
        type: 'image',
        title: cleanTitle.slice(0, 90),
        altText: desc || cleanTitle,
        thumbUrl: mediaUrl,
        mediaUrl,
        proxyThumbUrl: makeProxyUrl(mediaUrl),
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: licenseRaw || 'CC / Public Domain',
        author,
        sourceUrl: info.descriptionurl || 'https://commons.wikimedia.org',
        width: info.width,
        height: info.height,
      });
    }
    return { items: out, ok: true, status: res.status };
  } catch {
    return { items: [], ok: false };
  }
}

async function searchNasaImages(query: string, limit = 5): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number }> {
  try {
    const url = new URL('https://images-api.nasa.gov/search');
    url.searchParams.set('q', query);
    url.searchParams.set('media_type', 'image');
    url.searchParams.set('page_size', String(limit));

    const res = await fetchWithTimeout(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return { items: [], ok: false, status: res.status };
    const data = (await res.json()) as {
      collection?: {
        items?: Array<{
          data?: Array<{ nasa_id?: string; title?: string; description?: string; photographer?: string }>;
          links?: Array<{ href?: string; rel?: string }>;
        }>;
      };
    };

    const out: StockMediaItem[] = [];
    for (const item of data.collection?.items || []) {
      const meta = item.data?.[0];
      const imgHref = item.links?.find((l) => l.href && validateAllowedMediaUrl(l.href))?.href;
      if (!meta || !imgHref) continue;
      const title = (meta.title || 'NASA Image').slice(0, 90);
      const desc = stripHtmlTags(meta.description || title).slice(0, 180);
      out.push({
        id: `nasa_${meta.nasa_id || out.length}`,
        source: 'nasa',
        type: 'image',
        title,
        altText: desc || title,
        thumbUrl: imgHref,
        mediaUrl: imgHref,
        proxyThumbUrl: makeProxyUrl(imgHref),
        proxyMediaUrl: makeProxyUrl(imgHref),
        license: 'Public Domain (NASA)',
        author: meta.photographer || 'NASA',
        sourceUrl: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id || '')}`,
      });
    }
    return { items: out, ok: true, status: res.status };
  } catch {
    return { items: [], ok: false };
  }
}

async function searchOpenverseImages(query: string, limit = 6): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number }> {
  const runOnce = async (q: string) => {
    const url = new URL('https://api.openverse.org/v1/images/');
    url.searchParams.set('q', q);
    url.searchParams.set('license_type', 'commercial');
    url.searchParams.set('mature', 'false');
    url.searchParams.set('page_size', String(limit));

    const res = await fetchWithTimeout(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return { items: [] as StockMediaItem[], ok: false, status: res.status };
    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        title?: string;
        url?: string;
        thumbnail?: string;
        license?: string;
        creator?: string;
        foreign_landing_url?: string;
        width?: number;
        height?: number;
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const r of data.results || []) {
      if (!r.id) continue;
      const fallbackThumb = `https://api.openverse.org/v1/images/${encodeURIComponent(r.id)}/thumb/`;
      const thumbCandidate = r.thumbnail && validateAllowedMediaUrl(r.thumbnail) ? r.thumbnail : fallbackThumb;
      const directCandidate = r.url && validateAllowedMediaUrl(r.url) ? r.url : thumbCandidate;
      if (!validateAllowedMediaUrl(directCandidate)) continue;

      const title = (r.title || 'Openverse CC image').slice(0, 90);
      out.push({
        id: `ov_${r.id}`,
        source: 'openverse',
        type: 'image',
        title,
        altText: title,
        thumbUrl: thumbCandidate,
        mediaUrl: directCandidate,
        proxyThumbUrl: makeProxyUrl(thumbCandidate),
        proxyMediaUrl: makeProxyUrl(directCandidate),
        license: (r.license || 'CC').toUpperCase(),
        author: (r.creator || 'Openverse contributor').slice(0, 80),
        sourceUrl: r.foreign_landing_url || 'https://openverse.org',
        width: r.width,
        height: r.height,
      });
    }
    return { items: out, ok: true, status: res.status };
  };

  try {
    const first = await runOnce(query);
    if (first.items.length > 0 || !first.ok) return first;
    const shortQ = simplifyQueryToKeywords(query, 2);
    if (shortQ && shortQ.toLowerCase() !== query.trim().toLowerCase()) {
      return await runOnce(shortQ);
    }
    return first;
  } catch {
    return { items: [], ok: false };
  }
}

async function searchOpenverseAudio(
  query: string,
  limit = 6,
  strictCc0 = false
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number }> {
  const cacheKey = `${strictCc0 ? 'cc0' : 'all'}:${limit}:${query.trim().toLowerCase()}`;
  const cached = openverseAudioCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 30 * 60_000) {
    return cached.result;
  }

  const runOnce = async (q: string, useCommercialFallback = false) => {
    if (!canCallOpenverseApi()) {
      return { items: [] as StockMediaItem[], ok: false, status: 429 };
    }
    const url = new URL('https://api.openverse.org/v1/audio/');
    url.searchParams.set('q', q);
    if (useCommercialFallback && !strictCc0) {
      url.searchParams.set('license_type', 'commercial');
    } else {
      url.searchParams.set('license', strictCc0 ? 'cc0' : 'cc0,pdm');
    }
    url.searchParams.set('mature', 'false');
    url.searchParams.set('page_size', String(limit));

    const res = await fetchWithTimeout(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return { items: [] as StockMediaItem[], ok: false, status: res.status };
    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        title?: string;
        url?: string;
        license?: string;
        creator?: string;
        foreign_landing_url?: string;
        duration?: number;
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const r of data.results || []) {
      if (!r.id || !r.url || !validateAllowedMediaUrl(r.url)) continue;
      const licLower = String(r.license || '').trim().toLowerCase();
      if (strictCc0 && licLower && licLower !== 'cc0' && licLower !== 'pdm') continue;
      const title = (r.title || 'Openverse Audio Track').slice(0, 90);
      const licUpper = (r.license || 'CC0').toUpperCase();
      out.push({
        id: `ova_${r.id}`,
        source: 'openverse',
        type: 'audio',
        title,
        altText: `${title} (${licUpper} commercial-safe audio)`,
        thumbUrl: '',
        mediaUrl: r.url,
        proxyThumbUrl: '',
        proxyMediaUrl: makeProxyUrl(r.url),
        license: licUpper,
        author: (r.creator || 'Openverse contributor').slice(0, 80),
        sourceUrl: r.foreign_landing_url || 'https://openverse.org',
        durationSec: typeof r.duration === 'number' ? Math.round(r.duration / 1000) : undefined,
      });
    }
    return { items: out, ok: true, status: res.status };
  };

  try {
    const first = await runOnce(query, false);
    if (first.items.length > 0 || !first.ok) {
      if (first.ok) openverseAudioCache.set(cacheKey, { ts: Date.now(), result: first });
      return first;
    }
    const shortQ = simplifyQueryToKeywords(query, 2);
    if (shortQ && shortQ.toLowerCase() !== query.trim().toLowerCase()) {
      const retryCc0 = await runOnce(shortQ, false);
      if (retryCc0.items.length > 0 || strictCc0) {
        if (retryCc0.ok) openverseAudioCache.set(cacheKey, { ts: Date.now(), result: retryCc0 });
        return retryCc0;
      }
    }
    if (strictCc0) {
      openverseAudioCache.set(cacheKey, { ts: Date.now(), result: first });
      return first;
    }
    const fallbackRes = await runOnce(shortQ || query, true);
    if (fallbackRes.ok) openverseAudioCache.set(cacheKey, { ts: Date.now(), result: fallbackRes });
    return fallbackRes;
  } catch {
    return { items: [], ok: false };
  }
}

async function searchPixabayImages(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 6
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) return { items: [], ok: false };

  const safeLimit = Math.max(3, Math.min(50, Math.trunc(limit)));
  const runOnce = async (q: string) => {
    const url = new URL('https://pixabay.com/api/');
    url.searchParams.set('key', cleanKey);
    url.searchParams.set('q', q);
    url.searchParams.set('image_type', 'photo');
    url.searchParams.set('safesearch', 'true');
    if (orientation === 'landscape') url.searchParams.set('orientation', 'horizontal');
    else if (orientation === 'portrait') url.searchParams.set('orientation', 'vertical');
    url.searchParams.set('per_page', String(safeLimit));

    const res = await fetchWithTimeout(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => '')).slice(0, 140);
      return { items: [] as StockMediaItem[], ok: false, status: res.status, error: errBody || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      hits?: Array<{
        id?: number;
        tags?: string;
        webformatURL?: string;
        largeImageURL?: string;
        user?: string;
        pageURL?: string;
        imageWidth?: number;
        imageHeight?: number;
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const h of data.hits || []) {
      const mediaUrl = h.largeImageURL || h.webformatURL || '';
      const thumbUrl = h.webformatURL || mediaUrl;
      if (!validateAllowedMediaUrl(mediaUrl) || !validateAllowedMediaUrl(thumbUrl)) continue;
      const title = (h.tags || 'Pixabay stock photo').slice(0, 90);
      out.push({
        id: `px_${h.id || out.length}`,
        source: 'pixabay',
        type: 'image',
        title,
        altText: title,
        thumbUrl,
        mediaUrl,
        proxyThumbUrl: makeProxyUrl(thumbUrl),
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: 'Pixabay Content License (Free Commercial)',
        author: (h.user || 'Pixabay creator').slice(0, 80),
        sourceUrl: h.pageURL || 'https://pixabay.com',
        width: h.imageWidth,
        height: h.imageHeight,
      });
    }
    return { items: out, ok: true, status: res.status };
  };

  try {
    const first = await runOnce(query);
    if (!first.ok || first.items.length > 0) return first;
    const shortQ = simplifyQueryToKeywords(query, 2);
    if (shortQ && shortQ.toLowerCase() !== query.trim().toLowerCase()) {
      return await runOnce(shortQ);
    }
    return first;
  } catch (err) {
    return { items: [], ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

async function searchPixabayVideos(
  query: string,
  apiKey: string,
  limit = 3
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) return { items: [], ok: false };

  // Pixabay Videos API requires per_page >= 3 (otherwise HTTP 400 out of valid range)
  const safeLimit = Math.max(3, Math.min(50, Math.trunc(limit)));
  const runOnce = async (q: string) => {
    const url = new URL('https://pixabay.com/api/videos/');
    url.searchParams.set('key', cleanKey);
    url.searchParams.set('q', q);
    url.searchParams.set('safesearch', 'true');
    url.searchParams.set('per_page', String(safeLimit));

    const res = await fetchWithTimeout(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => '')).slice(0, 140);
      return { items: [] as StockMediaItem[], ok: false, status: res.status, error: errBody || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      hits?: Array<{
        id?: number;
        tags?: string;
        user?: string;
        pageURL?: string;
        duration?: number;
        videos?: {
          medium?: { url?: string; width?: number; height?: number; size?: number; thumbnail?: string };
          small?: { url?: string; width?: number; height?: number; size?: number; thumbnail?: string };
        };
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const h of data.hits || []) {
      const chosen =
        h.videos?.medium?.url && (h.videos.medium.size || 0) < MAX_PROXY_BYTES
          ? h.videos.medium
          : h.videos?.small;
      const mediaUrl = chosen?.url || '';
      if (!validateAllowedMediaUrl(mediaUrl)) continue;
      const rawThumb = chosen?.thumbnail || '';
      const validThumb = rawThumb && validateAllowedMediaUrl(rawThumb) ? rawThumb : '';
      const title = `${h.tags || 'Pixabay stock video'} (Video Clip)`.slice(0, 90);
      out.push({
        id: `pxv_${h.id || out.length}`,
        source: 'pixabay',
        type: 'video',
        title,
        altText: title,
        thumbUrl: validThumb,
        mediaUrl,
        proxyThumbUrl: validThumb ? makeProxyUrl(validThumb) : '',
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: 'Pixabay Video License (Free Commercial)',
        author: (h.user || 'Pixabay creator').slice(0, 80),
        sourceUrl: h.pageURL || 'https://pixabay.com',
        width: chosen?.width,
        height: chosen?.height,
        durationSec: typeof h.duration === 'number' ? Math.round(h.duration) : undefined,
      });
    }
    return { items: out, ok: true, status: res.status };
  };

  try {
    const first = await runOnce(query);
    if (!first.ok || first.items.length > 0) return first;
    const shortQ = simplifyQueryToKeywords(query, 2);
    if (shortQ && shortQ.toLowerCase() !== query.trim().toLowerCase()) {
      return await runOnce(shortQ);
    }
    return first;
  } catch (err) {
    return { items: [], ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

async function searchPexelsImages(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 6
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) return { items: [], ok: false };
  try {
    const url = new URL('https://api.pexels.com/v1/search');
    url.searchParams.set('query', query);
    url.searchParams.set('orientation', orientation);
    url.searchParams.set('per_page', String(limit));

    const res = await fetchWithTimeout(url.toString(), {
      headers: { Authorization: cleanKey, Accept: 'application/json' },
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => '')).slice(0, 140);
      return { items: [], ok: false, status: res.status, error: errBody || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      photos?: Array<{
        id?: number;
        alt?: string;
        photographer?: string;
        url?: string;
        width?: number;
        height?: number;
        src?: { large?: string; medium?: string };
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const p of data.photos || []) {
      const mediaUrl = p.src?.large || p.src?.medium || '';
      const thumbUrl = p.src?.medium || mediaUrl;
      if (!validateAllowedMediaUrl(mediaUrl) || !validateAllowedMediaUrl(thumbUrl)) continue;
      const title = (p.alt || 'Pexels stock photo').slice(0, 90);
      out.push({
        id: `pex_${p.id || out.length}`,
        source: 'pexels',
        type: 'image',
        title,
        altText: p.alt || title,
        thumbUrl,
        mediaUrl,
        proxyThumbUrl: makeProxyUrl(thumbUrl),
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: 'Pexels License (Free Commercial)',
        author: (p.photographer || 'Pexels photographer').slice(0, 80),
        sourceUrl: p.url || 'https://www.pexels.com',
        width: p.width,
        height: p.height,
      });
    }
    return { items: out, ok: true, status: res.status };
  } catch (err) {
    return { items: [], ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

async function searchPexelsVideos(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 3
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) return { items: [], ok: false };
  try {
    const url = new URL('https://api.pexels.com/videos/search');
    url.searchParams.set('query', query);
    url.searchParams.set('orientation', orientation);
    url.searchParams.set('per_page', String(limit));

    const res = await fetchWithTimeout(url.toString(), {
      headers: { Authorization: cleanKey, Accept: 'application/json' },
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => '')).slice(0, 140);
      return { items: [], ok: false, status: res.status, error: errBody || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      videos?: Array<{
        id?: number;
        url?: string;
        image?: string;
        duration?: number;
        width?: number;
        height?: number;
        user?: { name?: string };
        video_files?: Array<{ link?: string; width?: number; height?: number; file_type?: string }>;
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const v of data.videos || []) {
      const mp4Files = (v.video_files || []).filter(
        (f) => f.link && (f.file_type || '').includes('mp4') && validateAllowedMediaUrl(f.link)
      );
      if (!mp4Files.length) continue;
      // Prefer ~720p/SD MP4 so it fits smoothly inside the 15 MB proxy cap
      mp4Files.sort((a, b) => Math.abs((a.width || 720) - 960) - Math.abs((b.width || 720) - 960));
      const picked = mp4Files[0];
      const mediaUrl = picked.link || '';
      const thumbUrl = v.image && validateAllowedMediaUrl(v.image) ? v.image : '';
      if (!mediaUrl) continue;
      const slugTitle = (v.url || '').split('/').filter(Boolean).pop()?.replace(/-\d+$/, '').replace(/-/g, ' ') || query;
      const title = `${slugTitle} (HD Video Clip)`.slice(0, 90);
      out.push({
        id: `pexv_${v.id || out.length}`,
        source: 'pexels',
        type: 'video',
        title,
        altText: `${slugTitle} stock video clip`,
        thumbUrl,
        mediaUrl,
        proxyThumbUrl: thumbUrl ? makeProxyUrl(thumbUrl) : '',
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: 'Pexels Video License (Free Commercial)',
        author: (v.user?.name || 'Pexels videographer').slice(0, 80),
        sourceUrl: v.url || 'https://www.pexels.com',
        width: picked.width || v.width,
        height: picked.height || v.height,
        durationSec: typeof v.duration === 'number' ? Math.round(v.duration) : undefined,
      });
    }
    return { items: out, ok: true, status: res.status };
  } catch (err) {
    return { items: [], ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

async function searchFreesoundAudio(
  query: string,
  apiKey: string,
  limit = 6
): Promise<{ items: StockMediaItem[]; ok: boolean; status?: number; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) return { items: [], ok: false };

  const runOnce = async (q: string, filterExpr: string) => {
    const url = new URL('https://freesound.org/apiv2/search/text/');
    url.searchParams.set('query', q);
    if (filterExpr) url.searchParams.set('filter', filterExpr);
    url.searchParams.set('fields', 'id,name,username,url,duration,license,previews');
    url.searchParams.set('page_size', String(limit));
    url.searchParams.set('token', cleanKey);

    const res = await fetchWithTimeout(url.toString(), {
      headers: {
        Authorization: `Token ${cleanKey}`,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => '')).slice(0, 140);
      return { items: [] as StockMediaItem[], ok: false, status: res.status, error: errBody || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      results?: Array<{
        id?: number;
        name?: string;
        username?: string;
        url?: string;
        duration?: number;
        license?: string;
        previews?: { 'preview-hq-mp3'?: string; 'preview-lq-mp3'?: string };
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const r of data.results || []) {
      const mediaUrl = r.previews?.['preview-hq-mp3'] || r.previews?.['preview-lq-mp3'] || '';
      if (!validateAllowedMediaUrl(mediaUrl)) continue;
      const title = (r.name || 'Freesound Audio').slice(0, 90);
      const isCc0 = !r.license || /zero|cc0/i.test(r.license);
      const licLabel = isCc0 ? 'CC0 (Freesound)' : 'CC BY 4.0 (Freesound)';
      out.push({
        id: `fs_${r.id || out.length}`,
        source: 'freesound',
        type: 'audio',
        title,
        altText: `${title} (${licLabel})`,
        thumbUrl: '',
        mediaUrl,
        proxyThumbUrl: '',
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: licLabel,
        author: (r.username || 'Freesound creator').slice(0, 80),
        sourceUrl: r.url || 'https://freesound.org',
        durationSec: typeof r.duration === 'number' ? Math.round(r.duration) : undefined,
      });
    }
    return { items: out, ok: true, status: res.status };
  };

  try {
    const first = await runOnce(query, 'license:"Creative Commons 0"');
    if (!first.ok || first.items.length > 0) return first;
    const shortQ = simplifyQueryToKeywords(query, 2);
    if (shortQ) {
      const second = await runOnce(shortQ, 'license:"Creative Commons 0"');
      if (second.items.length > 0) return second;
      return await runOnce(shortQ, 'license:"Attribution"');
    }
    return first;
  } catch (err) {
    return { items: [], ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function testStockProviderKeys(keys: StockKeyConfig): Promise<StockProviderDiagnostic[]> {
  const emptyRes = (error: string): StockSearchResult => ({ items: [], ok: false, error });
  const [pixabayRes, pexelsRes, freesoundRes] = await Promise.all([
    keys.pixabayApiKey
      ? searchPixabayImages('nature mountain', keys.pixabayApiKey, 'landscape', 3)
      : Promise.resolve(emptyRes('Not configured')),
    keys.pexelsApiKey
      ? searchPexelsImages('nature mountain', keys.pexelsApiKey, 'landscape', 3)
      : Promise.resolve(emptyRes('Not configured')),
    keys.freesoundApiKey
      ? searchFreesoundAudio('ambient', keys.freesoundApiKey, 3)
      : Promise.resolve(emptyRes('Not configured')),
  ]);

  return [
    {
      provider: 'pixabay',
      configured: Boolean(keys.pixabayApiKey),
      ok: Boolean(keys.pixabayApiKey && pixabayRes.ok),
      status: pixabayRes.status,
      count: pixabayRes.items.length,
      error: pixabayRes.error,
    },
    {
      provider: 'pexels',
      configured: Boolean(keys.pexelsApiKey),
      ok: Boolean(keys.pexelsApiKey && pexelsRes.ok),
      status: pexelsRes.status,
      count: pexelsRes.items.length,
      error: pexelsRes.error,
    },
    {
      provider: 'freesound',
      configured: Boolean(keys.freesoundApiKey),
      ok: Boolean(keys.freesoundApiKey && freesoundRes.ok),
      status: freesoundRes.status,
      count: freesoundRes.items.length,
      error: freesoundRes.error,
    },
  ];
}

function orientationFitScore(item: StockMediaItem, orientation: StockOrientation): number {
  const w = item.width || 0;
  const h = item.height || 0;
  if (!w || !h) return 0;
  const ratio = w / h;
  if (orientation === 'portrait') return ratio <= 0.95 ? 2 : ratio <= 1.15 ? 1 : -1;
  if (orientation === 'square') return ratio >= 0.8 && ratio <= 1.25 ? 2 : 0;
  return ratio >= 1.15 ? 2 : ratio >= 0.95 ? 1 : -1;
}

export async function searchCopyrightFreeStock(opts: {
  query: string;
  mediaType: 'image' | 'audio';
  orientation?: StockOrientation;
  includeVideo?: boolean;
  strictCc0?: boolean;
  keys?: StockKeyConfig;
}): Promise<{ items: StockMediaItem[]; providersUsed: string[]; diagnostics: StockProviderDiagnostic[] }> {
  const q = opts.query.trim().slice(0, 140);
  const orientation: StockOrientation = opts.orientation || 'landscape';
  const keys = opts.keys || {};
  if (!q) return { items: [], providersUsed: [], diagnostics: [] };

  if (opts.mediaType === 'audio') {
    const strictCc0 = Boolean(opts.strictCc0);
    const [openverse, freesound] = await Promise.all([
      searchOpenverseAudio(q, 6, strictCc0),
      strictCc0 ? Promise.resolve({ items: [], ok: false } as StockSearchResult) : searchFreesoundAudio(q, keys.freesoundApiKey || '', 6),
    ]);
    const providersUsed = ['openverse-cc0'];
    if (!strictCc0 && keys.freesoundApiKey && freesound.ok) providersUsed.push('freesound');
    const diagnostics: StockProviderDiagnostic[] = [
      { provider: 'openverse', configured: true, ok: openverse.ok, status: openverse.status, count: openverse.items.length },
      {
        provider: 'freesound',
        configured: Boolean(!strictCc0 && keys.freesoundApiKey),
        ok: freesound.ok,
        status: freesound.status,
        count: freesound.items.length,
        error: freesound.error,
      },
    ];
    return { items: [...freesound.items, ...openverse.items].slice(0, 10), providersUsed, diagnostics };
  }

  const wantVideo = Boolean(opts.includeVideo && (keys.pexelsApiKey || keys.pixabayApiKey));

  const noVideo: StockSearchResult = { items: [], ok: false };
  const [pexelsVids, pixabayVids, pixabay, pexels, wikimedia, nasa, openverse] = await Promise.all([
    wantVideo ? searchPexelsVideos(q, keys.pexelsApiKey || '', orientation, 3) : Promise.resolve(noVideo),
    wantVideo ? searchPixabayVideos(q, keys.pixabayApiKey || '', 3) : Promise.resolve(noVideo),
    searchPixabayImages(q, keys.pixabayApiKey || '', orientation, 6),
    searchPexelsImages(q, keys.pexelsApiKey || '', orientation, 5),
    searchWikimediaImages(q, 5),
    searchNasaImages(q, 4),
    searchOpenverseImages(q, 6),
  ]);

  const providersUsed: string[] = [];
  if (keys.pixabayApiKey && pixabay.ok) providersUsed.push('pixabay');
  if (keys.pexelsApiKey && pexels.ok) providersUsed.push('pexels');
  if (wantVideo && (pexelsVids.items.length || pixabayVids.items.length)) providersUsed.push('stock-video');
  providersUsed.push('wikimedia-commons', 'nasa-library', 'openverse-commercial');

  const diagnostics: StockProviderDiagnostic[] = [
    {
      provider: 'pixabay',
      configured: Boolean(keys.pixabayApiKey),
      ok: pixabay.ok || pixabayVids.ok,
      status: pixabay.status ?? pixabayVids.status,
      count: pixabay.items.length + pixabayVids.items.length,
      error: pixabay.error || pixabayVids.error,
    },
    {
      provider: 'pexels',
      configured: Boolean(keys.pexelsApiKey),
      ok: pexels.ok || pexelsVids.ok,
      status: pexels.status ?? pexelsVids.status,
      count: pexels.items.length + pexelsVids.items.length,
      error: pexels.error || pexelsVids.error,
    },
    { provider: 'wikimedia', configured: true, ok: wikimedia.ok, status: wikimedia.status, count: wikimedia.items.length },
    { provider: 'nasa', configured: true, ok: nasa.ok, status: nasa.status, count: nasa.items.length },
    { provider: 'openverse', configured: true, ok: openverse.ok, status: openverse.status, count: openverse.items.length },
  ];

  // Put matching-orientation photos & optional moving stock video clips at top
  const photos = [...pexels.items, ...pixabay.items, ...wikimedia.items, ...openverse.items, ...nasa.items].sort(
    (a, b) => orientationFitScore(b, orientation) - orientationFitScore(a, orientation)
  );
  const videos = [...pexelsVids.items, ...pixabayVids.items].sort(
    (a, b) => orientationFitScore(b, orientation) - orientationFitScore(a, orientation)
  );

  // Interleave 1 video clip near top when available, followed by crisp orientation-matched photos
  const combined = videos.length ? [videos[0], ...photos.slice(0, 2), ...videos.slice(1), ...photos.slice(2)] : photos;

  const seen = new Set<string>();
  const deduped: StockMediaItem[] = [];
  for (const item of combined) {
    if (seen.has(item.mediaUrl)) continue;
    seen.add(item.mediaUrl);
    deduped.push(item);
    if (deduped.length >= 12) break;
  }
  return { items: deduped, providersUsed, diagnostics };
}

export async function proxyAllowlistedMedia(rawUrl: string): Promise<Response> {
  const initialUrl = validateAllowedMediaUrl(rawUrl);
  if (!initialUrl) {
    return new Response(JSON.stringify({ error: 'Blocked or unsupported media host.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  let currentUrl = initialUrl;
  let upstreamRes: Response | null = null;

  for (let hop = 0; hop < 4; hop++) {
    try {
      upstreamRes = await fetchWithTimeout(
        currentUrl.toString(),
        {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'image/webp,image/jpeg,image/png,audio/*,video/*,*/*;q=0.5',
          },
        },
        14_000
      );
    } catch {
      return new Response(JSON.stringify({ error: 'Failed to reach upstream stock media host.' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const location = upstreamRes.headers.get('location');
      if (!location) {
        return new Response(JSON.stringify({ error: 'Invalid redirect from stock host.' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      let nextAbs: URL;
      try {
        nextAbs = new URL(location, currentUrl);
      } catch {
        return new Response(JSON.stringify({ error: 'Malformed redirect URL.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      const validatedNext = validateAllowedMediaUrl(nextAbs.toString());
      if (!validatedNext) {
        return new Response(JSON.stringify({ error: 'Redirect target host is not allowlisted.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      currentUrl = validatedNext;
      continue;
    }
    break;
  }

  if (!upstreamRes || !upstreamRes.ok) {
    return new Response(JSON.stringify({ error: `Stock media fetch returned ${upstreamRes?.status || 502}.` }), {
      status: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const contentType = (upstreamRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const allowedMime =
    (contentType.startsWith('image/') && contentType !== 'image/svg+xml') ||
    contentType.startsWith('audio/') ||
    contentType.startsWith('video/');

  if (!allowedMime) {
    return new Response(JSON.stringify({ error: 'Unsupported media MIME type returned upstream.' }), {
      status: 415,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const lenHeader = upstreamRes.headers.get('content-length');
  if (lenHeader) {
    const declared = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(declared) && declared > MAX_PROXY_BYTES) {
      return new Response(JSON.stringify({ error: 'Stock media file exceeds 15 MB limit.' }), {
        status: 413,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
  }

  const buf = await upstreamRes.arrayBuffer();
  if (buf.byteLength > MAX_PROXY_BYTES) {
    return new Response(JSON.stringify({ error: 'Stock media file exceeds 15 MB limit.' }), {
      status: 413,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
