import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const RECEIPTS_DIR = path.resolve(process.cwd(), 'storage', 'receipts');
const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const FALLBACK_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.FILE_SIGNING_SECRET || FALLBACK_SIGNING_SECRET;
}

export function ensureReceiptsDir() {
  if (!fs.existsSync(RECEIPTS_DIR)) {
    fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
  }
}

export function savePrivateReceiptFile(
  base64Content: string,
  originalName: string,
  mimeType: string
): { storedName: string; safeOriginalName: string; mimeType: string } {
  const ext = ALLOWED_MIME_TYPES[mimeType];
  if (!ext) {
    throw new Error('รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP) หรือ PDF เท่านั้น');
  }

  const cleanedBase64 = base64Content.includes(',')
    ? base64Content.split(',')[1]
    : base64Content;
  const buffer = Buffer.from(cleanedBase64, 'base64');

  if (buffer.length === 0) {
    throw new Error('ไฟล์แนบว่างเปล่า');
  }
  if (buffer.length > 8 * 1024 * 1024) {
    throw new Error('ขนาดไฟล์แนบต้องไม่เกิน 8 MB');
  }

  ensureReceiptsDir();
  const storedName = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.resolve(RECEIPTS_DIR, storedName);
  if (!targetPath.startsWith(RECEIPTS_DIR + path.sep)) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }

  fs.writeFileSync(targetPath, buffer);
  const safeOriginalName = path.basename(originalName || `receipt${ext}`).slice(0, 120);
  return { storedName, safeOriginalName, mimeType };
}

export function createSignedFileToken(storedName: string, ttlSeconds = 900): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ f: path.basename(storedName), exp })).toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedFileToken(token: string): { filePath: string; fileName: string } | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      f?: string;
      exp?: number;
    };
    if (!parsed.f || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    const safeName = path.basename(parsed.f);
    const resolved = path.resolve(RECEIPTS_DIR, safeName);
    if (!resolved.startsWith(RECEIPTS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return null;
    }
    return { filePath: resolved, fileName: safeName };
  } catch {
    return null;
  }
}
