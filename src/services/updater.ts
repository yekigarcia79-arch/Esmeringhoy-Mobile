/**
 * GitHub Releases updater.
 *
 * The latest published release of the app repository is the source of truth:
 * its tag is the newest version, its APK asset is the download, and its body
 * is the release notes. Drafts and prereleases are ignored. The installed
 * version comes from the APK itself (PackageManager), so there is no separate
 * version file to keep in sync — publishing a release is the whole release
 * process.
 *
 * The native side (EsmUpdater) does the download with progress, verifies the
 * file (package name, signing certificate, version code, checksum) and opens
 * Android's own installer. Nothing here installs anything silently.
 */
import { DeviceEventEmitter, NativeModules } from 'react-native';

export const UPDATE_REPO = 'yekigarcia79-arch/Esmeringhoy-Mobile';
const API_LATEST = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
const API_RELEASES = `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=10`;
const ASSET_PREFIX = `https://github.com/${UPDATE_REPO}/releases/download/`;
const USER_AGENT = 'Esmeringhoy-Android/1.0';
const CHECK_TIMEOUT_MS = 12000;
const PROGRESS_EVENT = 'EsmUpdaterProgress';

export interface InstalledVersion {
  versionName: string;
  versionCode: number;
  packageName: string;
}

export interface ReleaseInfo {
  tag: string;
  /** The tag without its leading v: "v1.0.2" -> "1.0.2". */
  version: string;
  name: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  apkName: string;
  apkUrl: string;
  size: number;
  /** Lower-case hex SHA-256 when the release published one, else ''. */
  sha256: string;
}

export type UpdateCheck =
  | { status: 'available'; current: string; latest: string; release: ReleaseInfo }
  | { status: 'uptodate'; current: string; latest: string; release: ReleaseInfo }
  | { status: 'error'; current: string; error: string };

export interface DownloadProgress {
  received: number;
  total: number;
  percent: number;
}

export interface DownloadedUpdate {
  path: string;
  bytes: number;
  sha256: string;
}

export interface VerifyResult {
  ok: boolean;
  reason: string;
  packageName: string;
  signerMatch: boolean;
  versionCode: number;
  versionName: string;
  sha256: string;
  checksumMatch: boolean;
}

export interface InstallResult {
  started: boolean;
  needsPermission: boolean;
}

interface EsmUpdaterNative {
  getVersion(): Promise<InstalledVersion>;
  canInstall(): Promise<boolean>;
  openInstallSettings(): Promise<boolean>;
  cancelDownload(): Promise<boolean>;
  download(url: string, fileName: string): Promise<DownloadedUpdate>;
  verify(path: string, expectedSha256: string): Promise<VerifyResult>;
  install(path: string): Promise<InstallResult>;
  cleanup(): Promise<boolean>;
}

const native = NativeModules.EsmUpdater as EsmUpdaterNative | undefined;

/** "v1.0.2" or "1.0.2" -> [1, 0, 2]. A suffix after '-' is not part of the order. */
export function versionParts(raw: string): number[] {
  const clean = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
  return clean.split('.').map(part => {
    const n = parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
}

/** Semantic order: negative when a is older than b, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

export function cleanVersion(tag: string): string {
  return String(tag || '')
    .trim()
    .replace(/^v/i, '');
}

let installedCache: Promise<InstalledVersion> | null = null;

export function installedVersion(): Promise<InstalledVersion> {
  if (!native) {
    return Promise.reject(new Error('This build cannot read its own version.'));
  }
  if (!installedCache) {
    installedCache = native.getVersion().catch(error => {
      installedCache = null;
      throw error;
    });
  }
  return installedCache;
}

async function fetchJson(url: string): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': USER_AGENT,
        'x-github-api-version': '2022-11-28',
      },
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: controller.signal,
    });
    return res.ok ? await res.text() : '';
  } finally {
    clearTimeout(timer);
  }
}

function isPublished(release: Record<string, unknown>): boolean {
  return Boolean(release) && release.draft !== true && release.prerelease !== true;
}

function apkAsset(release: Record<string, unknown>): Record<string, unknown> | null {
  const assets = Array.isArray(release.assets) ? (release.assets as Array<Record<string, unknown>>) : [];
  const apks = assets.filter(asset => /\.apk$/i.test(String(asset?.name || '')));
  if (!apks.length) return null;
  const version = cleanVersion(String(release.tag_name || ''));
  // Prefer the asset that names this version, then one that names the app,
  // then whatever APK the release carries.
  return (
    apks.find(asset => version && String(asset.name).includes(version)) ??
    apks.find(asset => /esmeringhoy/i.test(String(asset.name))) ??
    apks[0]
  );
}

/** A 64-hex SHA-256 from a checksum asset or a "sha256: <hex>" line in the notes. */
async function checksumFor(release: Record<string, unknown>, apkName: string): Promise<string> {
  const assets = Array.isArray(release.assets) ? (release.assets as Array<Record<string, unknown>>) : [];
  const sums = assets.find(asset => /(\.sha256|sha256sums|checksums?)/i.test(String(asset?.name || '')));
  if (sums && typeof sums.browser_download_url === 'string' && sums.browser_download_url.startsWith(ASSET_PREFIX)) {
    try {
      const text = await fetchText(sums.browser_download_url);
      const lines = text.split(/\r?\n/);
      const named = lines.find(line => line.toLowerCase().includes(apkName.toLowerCase()));
      const match = /([a-f0-9]{64})/i.exec(named || text);
      if (match) return match[1].toLowerCase();
    } catch {
      // A missing checksum file is not a failed check: the signature and
      // package checks still run on the downloaded APK.
    }
  }
  const body = String(release.body || '');
  const inline = /sha-?256\s*[:=]\s*([a-f0-9]{64})/i.exec(body);
  return inline ? inline[1].toLowerCase() : '';
}

function toRelease(release: Record<string, unknown>, sha256: string): ReleaseInfo | null {
  const asset = apkAsset(release);
  if (!asset) return null;
  const url = String(asset.browser_download_url || '');
  if (!url.startsWith(ASSET_PREFIX) || !url.startsWith('https://')) return null;
  const tag = String(release.tag_name || '').trim();
  if (!tag) return null;
  return {
    tag,
    version: cleanVersion(tag),
    name: String(release.name || tag),
    notes: String(release.body || '').trim(),
    publishedAt: String(release.published_at || ''),
    htmlUrl: String(release.html_url || ''),
    apkName: String(asset.name || 'Esmeringhoy.apk'),
    apkUrl: url,
    size: Number(asset.size) || 0,
    sha256,
  };
}

function friendlyFailure(status: number): string {
  if (status === 403 || status === 429) {
    return 'GitHub is limiting update checks right now. Try again in a little while.';
  }
  if (status === 404) return 'No published release was found yet.';
  return `GitHub answered with an error (${status}). Try again later.`;
}

/**
 * Asks GitHub for the latest published release and compares it with the
 * installed app. Never throws: a failed check is a status the UI can show
 * while the app keeps working.
 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  let current = '';
  try {
    const installed = await installedVersion();
    current = installed.versionName || '0.0.0';
  } catch {
    current = '0.0.0';
  }
  if (!native) {
    return { status: 'error', current, error: 'This build cannot check for updates.' };
  }
  try {
    let release: Record<string, unknown> | null = null;
    const latest = await fetchJson(API_LATEST);
    if (latest.status === 200 && latest.body && typeof latest.body === 'object') {
      release = latest.body as Record<string, unknown>;
    } else if (latest.status !== 404) {
      return { status: 'error', current, error: friendlyFailure(latest.status) };
    }
    // /releases/latest already skips drafts and prereleases; if it ever hands
    // one back, look through the list for the newest published release.
    if (!release || !isPublished(release)) {
      const list = await fetchJson(API_RELEASES);
      if (list.status !== 200 || !Array.isArray(list.body)) {
        return { status: 'error', current, error: friendlyFailure(list.status) };
      }
      const published = (list.body as Array<Record<string, unknown>>).filter(isPublished);
      release = published[0] ?? null;
    }
    if (!release) {
      return { status: 'error', current, error: 'No published release was found yet.' };
    }
    const asset = apkAsset(release);
    const sha256 = asset ? await checksumFor(release, String(asset.name || '')) : '';
    const info = toRelease(release, sha256);
    if (!info) {
      return { status: 'error', current, error: 'The latest release has no APK attached yet.' };
    }
    if (compareVersions(info.version, current) > 0) {
      return { status: 'available', current, latest: info.version, release: info };
    }
    return { status: 'uptodate', current, latest: info.version, release: info };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    const offline = /network request failed|failed to fetch|aborted|timeout|network error/i.test(message);
    return {
      status: 'error',
      current,
      error: offline
        ? 'Could not reach GitHub. Check your connection and try again.'
        : 'Could not check for updates right now. Try again later.',
    };
  }
}

export const updater = {
  available: Boolean(native),
  check: checkForUpdate,
  installedVersion,
  canInstall: (): Promise<boolean> => (native ? native.canInstall().catch(() => false) : Promise.resolve(false)),
  openInstallSettings: (): Promise<boolean> =>
    native ? native.openInstallSettings().catch(() => false) : Promise.resolve(false),
  cancelDownload: (): Promise<boolean> => (native ? native.cancelDownload().catch(() => false) : Promise.resolve(false)),
  cleanup: (): Promise<boolean> => (native ? native.cleanup().catch(() => false) : Promise.resolve(false)),
  verify: (path: string, expectedSha256: string): Promise<VerifyResult> => {
    if (!native) return Promise.reject(new Error('This build cannot verify updates.'));
    return native.verify(path, expectedSha256);
  },
  install: (path: string): Promise<InstallResult> => {
    if (!native) return Promise.reject(new Error('This build cannot open the installer.'));
    return native.install(path);
  },
  /**
   * Downloads the release APK with progress. Resolves with the file path and
   * its SHA-256; rejects with "cancelled" when the user stopped it.
   */
  download: (release: ReleaseInfo, onProgress?: (progress: DownloadProgress) => void): Promise<DownloadedUpdate> => {
    if (!native) return Promise.reject(new Error('This build cannot download updates.'));
    const subscription = onProgress
      ? DeviceEventEmitter.addListener(PROGRESS_EVENT, (event: DownloadProgress) => {
          onProgress({
            received: Number(event?.received) || 0,
            total: Number(event?.total) || 0,
            percent: Number(event?.percent) || 0,
          });
        })
      : null;
    return native.download(release.apkUrl, release.apkName).finally(() => {
      subscription?.remove();
    });
  },
};
