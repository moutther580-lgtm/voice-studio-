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

const USER_AGENT = 'VoiceStudioAutomation/1.0 (https://voice-studio-three.vercel.app; moutther580@gmail.com)';
const MAX_PROXY_BYTES = 15 * 1024 * 1024;

const EXACT_ALLOWED_MEDIA_HOSTS = new Set([
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'images-assets.nasa.gov',
  'images-api.nasa.gov',
  'api.openverse.org',
  'live.staticflickr.com',
  'cdn.pixabay.com',
  'pixabay.com',
  'images.pexels.com',
  'videos.pexels.com',
  'freesound.org',
  'cdn.freesound.org',
  'archive.org',
]);

const ARCHIVE_SUBDOMAIN_RE = /^ia\d{6,9}\.us\.archive\.org$/;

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

async function searchWikimediaImages(query: string, limit = 6): Promise<StockMediaItem[]> {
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

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchNasaImages(query: string, limit = 5): Promise<StockMediaItem[]> {
  try {
    const url = new URL('https://images-api.nasa.gov/search');
    url.searchParams.set('q', query);
    url.searchParams.set('media_type', 'image');
    url.searchParams.set('page_size', String(limit));

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchOpenverseImages(query: string, limit = 6): Promise<StockMediaItem[]> {
  try {
    const url = new URL('https://api.openverse.org/v1/images/');
    url.searchParams.set('q', query);
    url.searchParams.set('license_type', 'commercial');
    url.searchParams.set('page_size', String(limit));

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchOpenverseAudio(query: string, limit = 6): Promise<StockMediaItem[]> {
  try {
    const url = new URL('https://api.openverse.org/v1/audio/');
    url.searchParams.set('q', query);
    url.searchParams.set('license', 'cc0');
    url.searchParams.set('page_size', String(limit));

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
      const title = (r.title || 'CC0 Audio Track').slice(0, 90);
      out.push({
        id: `ova_${r.id}`,
        source: 'openverse',
        type: 'audio',
        title,
        altText: `${title} (CC0 Public Domain audio)`,
        thumbUrl: '',
        mediaUrl: r.url,
        proxyThumbUrl: '',
        proxyMediaUrl: makeProxyUrl(r.url),
        license: (r.license || 'CC0').toUpperCase(),
        author: (r.creator || 'Openverse CC0').slice(0, 80),
        sourceUrl: r.foreign_landing_url || 'https://openverse.org',
        durationSec: typeof r.duration === 'number' ? Math.round(r.duration / 1000) : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchPixabayImages(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 6
): Promise<StockMediaItem[]> {
  if (!apiKey) return [];
  try {
    const url = new URL('https://pixabay.com/api/');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('q', query);
    url.searchParams.set('image_type', 'photo');
    url.searchParams.set('safesearch', 'true');
    if (orientation === 'landscape') url.searchParams.set('orientation', 'horizontal');
    else if (orientation === 'portrait') url.searchParams.set('orientation', 'vertical');
    url.searchParams.set('per_page', String(limit));

    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchPixabayVideos(query: string, apiKey: string, limit = 3): Promise<StockMediaItem[]> {
  if (!apiKey) return [];
  try {
    const url = new URL('https://pixabay.com/api/videos/');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('q', query);
    url.searchParams.set('safesearch', 'true');
    url.searchParams.set('per_page', String(limit));

    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchPexelsImages(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 6
): Promise<StockMediaItem[]> {
  if (!apiKey) return [];
  try {
    const url = new URL('https://api.pexels.com/v1/search');
    url.searchParams.set('query', query);
    url.searchParams.set('orientation', orientation);
    url.searchParams.set('per_page', String(limit));

    const res = await fetch(url.toString(), {
      headers: { Authorization: apiKey, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchPexelsVideos(
  query: string,
  apiKey: string,
  orientation: StockOrientation,
  limit = 3
): Promise<StockMediaItem[]> {
  if (!apiKey) return [];
  try {
    const url = new URL('https://api.pexels.com/videos/search');
    url.searchParams.set('query', query);
    url.searchParams.set('orientation', orientation);
    url.searchParams.set('per_page', String(limit));

    const res = await fetch(url.toString(), {
      headers: { Authorization: apiKey, Accept: 'application/json' },
    });
    if (!res.ok) return [];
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
    return out;
  } catch {
    return [];
  }
}

async function searchFreesoundAudio(query: string, apiKey: string, limit = 6): Promise<StockMediaItem[]> {
  if (!apiKey) return [];
  try {
    const url = new URL('https://freesound.org/apiv2/search/text/');
    url.searchParams.set('query', query);
    url.searchParams.set('filter', 'license:"Creative Commons 0"');
    url.searchParams.set('fields', 'id,name,username,url,duration,previews');
    url.searchParams.set('page_size', String(limit));
    url.searchParams.set('token', apiKey);

    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        id?: number;
        name?: string;
        username?: string;
        url?: string;
        duration?: number;
        previews?: { 'preview-hq-mp3'?: string; 'preview-lq-mp3'?: string };
      }>;
    };

    const out: StockMediaItem[] = [];
    for (const r of data.results || []) {
      const mediaUrl = r.previews?.['preview-hq-mp3'] || r.previews?.['preview-lq-mp3'] || '';
      if (!validateAllowedMediaUrl(mediaUrl)) continue;
      const title = (r.name || 'Freesound CC0').slice(0, 90);
      out.push({
        id: `fs_${r.id || out.length}`,
        source: 'freesound',
        type: 'audio',
        title,
        altText: `${title} (Freesound CC0 audio)`,
        thumbUrl: '',
        mediaUrl,
        proxyThumbUrl: '',
        proxyMediaUrl: makeProxyUrl(mediaUrl),
        license: 'CC0 (Freesound)',
        author: (r.username || 'Freesound creator').slice(0, 80),
        sourceUrl: r.url || 'https://freesound.org',
        durationSec: typeof r.duration === 'number' ? Math.round(r.duration) : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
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
  keys?: StockKeyConfig;
}): Promise<{ items: StockMediaItem[]; providersUsed: string[] }> {
  const q = opts.query.trim().slice(0, 140);
  const orientation: StockOrientation = opts.orientation || 'landscape';
  const keys = opts.keys || {};
  if (!q) return { items: [], providersUsed: [] };

  if (opts.mediaType === 'audio') {
    const [openverse, freesound] = await Promise.all([
      searchOpenverseAudio(q, 6),
      searchFreesoundAudio(q, keys.freesoundApiKey || '', 6),
    ]);
    const providersUsed = ['openverse-cc0'];
    if (keys.freesoundApiKey) providersUsed.push('freesound-cc0');
    return { items: [...freesound, ...openverse].slice(0, 10), providersUsed };
  }

  const wantVideo = Boolean(opts.includeVideo && (keys.pexelsApiKey || keys.pixabayApiKey));

  const [pexelsVids, pixabayVids, pixabay, pexels, wikimedia, nasa, openverse] = await Promise.all([
    wantVideo ? searchPexelsVideos(q, keys.pexelsApiKey || '', orientation, 2) : Promise.resolve([]),
    wantVideo ? searchPixabayVideos(q, keys.pixabayApiKey || '', 2) : Promise.resolve([]),
    searchPixabayImages(q, keys.pixabayApiKey || '', orientation, 5),
    searchPexelsImages(q, keys.pexelsApiKey || '', orientation, 5),
    searchWikimediaImages(q, 5),
    searchNasaImages(q, 4),
    searchOpenverseImages(q, 6),
  ]);

  const providersUsed: string[] = [];
  if (keys.pixabayApiKey) providersUsed.push('pixabay');
  if (keys.pexelsApiKey) providersUsed.push('pexels');
  if (wantVideo && (pexelsVids.length || pixabayVids.length)) providersUsed.push('stock-video');
  providersUsed.push('wikimedia-commons', 'nasa-library', 'openverse-commercial');

  // Put matching-orientation photos & optional moving stock video clips at top
  const photos = [...pexels, ...pixabay, ...wikimedia, ...openverse, ...nasa].sort(
    (a, b) => orientationFitScore(b, orientation) - orientationFitScore(a, orientation)
  );
  const videos = [...pexelsVids, ...pixabayVids].sort(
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
  return { items: deduped, providersUsed };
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
      upstreamRes = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'image/webp,image/jpeg,image/png,audio/*,video/*,*/*;q=0.5',
        },
      });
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
