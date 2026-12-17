import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface IntelligencePost {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body: string;
  imageUrl: string | null;
  imagePath: string | null;
  published: boolean;
  publishedAt: string;
  views: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublishIntelligencePayload {
  title: string;
  summary?: string | null;
  body: string;
  publishedAt?: string | null;
  imageDataBase64?: string | null;
  imageMimeType?: string | null;
  imageFilename?: string | null;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const POSTS_FILE = path.join(DATA_DIR, 'intelligence-posts.json');
const IMAGES_DIR = path.join(DATA_DIR, 'intelligence-images');

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

const MAX_IMAGE_BYTES = 4_500_000;

function ensureStorageDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
  }
}

function readPostsFile(): IntelligencePost[] {
  try {
    if (!fs.existsSync(POSTS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf-8')) as IntelligencePost[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePostsFile(posts: IntelligencePost[]): void {
  ensureStorageDirs();
  fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf-8');
}

function makeSlug(title: string, existingSlugs: Set<string>): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'market-insight';
  if (!existingSlugs.has(base)) return base;
  for (let i = 2; i < 99; i += 1) {
    const candidate = `${base}-${i}`.slice(0, 80);
    if (!existingSlugs.has(candidate)) return candidate;
  }
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

function normalizePublishedAt(raw?: string | null): string {
  const nowIso = new Date().toISOString();
  if (!raw || typeof raw !== 'string') return nowIso;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (trimmed === nowIso.slice(0, 10)) return nowIso;
    return `${trimmed}T07:00:00.000Z`;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : nowIso;
}

export function listPublicIntelligencePosts(): IntelligencePost[] {
  const nowMs = Date.now();
  return readPostsFile()
    .filter((p) => p.published && Date.parse(p.publishedAt) <= nowMs)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function listAllIntelligencePosts(): IntelligencePost[] {
  return readPostsFile().sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function incrementIntelligencePostView(postId: string): { ok: boolean; views?: number } {
  const cleanId = String(postId || '').trim();
  if (!cleanId) return { ok: false };
  const posts = readPostsFile();
  const nowMs = Date.now();
  const idx = posts.findIndex(
    (p) => p.id === cleanId && p.published && Date.parse(p.publishedAt) <= nowMs
  );
  if (idx === -1) return { ok: false };
  posts[idx] = {
    ...posts[idx],
    views: (posts[idx].views || 0) + 1,
  };
  writePostsFile(posts);
  return { ok: true, views: posts[idx].views };
}

export function publishIntelligencePost(input: PublishIntelligencePayload): {
  ok: boolean;
  post?: IntelligencePost;
  error?: string;
} {
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 180) : '';
  const summary =
    typeof input.summary === 'string' && input.summary.trim()
      ? input.summary.trim().slice(0, 400)
      : null;
  const body = typeof input.body === 'string' ? input.body.trim().slice(0, 20000) : '';

  if (title.length < 2) {
    return { ok: false, error: 'Title must be at least 2 characters.' };
  }
  if (body.length < 10) {
    return { ok: false, error: 'Post body must be at least 10 characters.' };
  }

  let imageUrl: string | null = null;
  let imagePath: string | null = null;

  if (input.imageDataBase64) {
    const mime = typeof input.imageMimeType === 'string' ? input.imageMimeType.toLowerCase().trim() : '';
    const ext = MIME_TO_EXT[mime];
    if (!ext) {
      return { ok: false, error: 'Unsupported image format. Upload PNG, JPG, WebP, or GIF.' };
    }
    const base64Body = input.imageDataBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buf = Buffer.from(base64Body, 'base64');
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'Image must be between 1 byte and 4.5 MB.' };
    }

    ensureStorageDirs();
    const safeFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const targetPath = path.resolve(IMAGES_DIR, safeFilename);
    if (!targetPath.startsWith(IMAGES_DIR + path.sep)) {
      return { ok: false, error: 'Invalid image storage path.' };
    }
    fs.writeFileSync(targetPath, buf);
    imagePath = safeFilename;
    imageUrl = `/api/intelligence/images/${encodeURIComponent(safeFilename)}`;
  }

  const posts = readPostsFile();
  const existingSlugs = new Set(posts.map((p) => p.slug));
  const nowIso = new Date().toISOString();
  const post: IntelligencePost = {
    id: crypto.randomUUID(),
    slug: makeSlug(title, existingSlugs),
    title,
    summary,
    body,
    imageUrl,
    imagePath,
    published: true,
    publishedAt: normalizePublishedAt(input.publishedAt),
    views: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  posts.unshift(post);
  writePostsFile(posts);
  return { ok: true, post };
}

export function updateIntelligencePostDate(
  postId: string,
  publishedAtRaw: string
): { ok: boolean; post?: IntelligencePost; error?: string } {
  const cleanId = String(postId || '').trim();
  const cleanDate = String(publishedAtRaw || '').trim();
  if (!cleanId || !cleanDate) {
    return { ok: false, error: 'Post ID and publication date are required.' };
  }
  const posts = readPostsFile();
  const idx = posts.findIndex((p) => p.id === cleanId);
  if (idx === -1) return { ok: false, error: 'Post not found.' };

  const updated: IntelligencePost = {
    ...posts[idx],
    publishedAt: normalizePublishedAt(cleanDate),
    updatedAt: new Date().toISOString(),
  };
  posts[idx] = updated;
  writePostsFile(posts);
  return { ok: true, post: updated };
}

export function deleteIntelligencePost(postId: string): { ok: boolean; error?: string } {
  const cleanId = String(postId || '').trim();
  if (!cleanId) return { ok: false, error: 'Post ID required.' };
  const posts = readPostsFile();
  const target = posts.find((p) => p.id === cleanId);
  if (!target) return { ok: false, error: 'Post not found.' };

  if (target.imagePath) {
    const baseName = path.basename(target.imagePath);
    const resolved = path.resolve(IMAGES_DIR, baseName);
    if (resolved.startsWith(IMAGES_DIR + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  writePostsFile(posts.filter((p) => p.id !== cleanId));
  return { ok: true };
}

export function resolveSafeIntelligenceImage(rawFilename: string): {
  filePath: string;
  mimeType: string;
} | null {
  const safeBase = path.basename(String(rawFilename || ''));
  if (!/^[a-zA-Z0-9._-]+$/.test(safeBase)) return null;
  const ext = path.extname(safeBase).replace(/^\./, '').toLowerCase();
  const mimeType = EXT_TO_MIME[ext];
  if (!mimeType) return null;

  const resolved = path.resolve(IMAGES_DIR, safeBase);
  if (!resolved.startsWith(IMAGES_DIR + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return { filePath: resolved, mimeType };
}
