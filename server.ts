import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import type { ViteDevServer } from 'vite';
import dotenv from 'dotenv';

dotenv.config();

const baseDir = process.cwd();
const dataDir = path.resolve(baseDir, 'data');
const fallbackDataDir = path.resolve(os.tmpdir(), 'william-co-data');
const adminsFilePath = path.resolve(dataDir, 'admins.json');
const firebaseConfigPath = path.resolve(baseDir, 'firebase-applet-config.json');

// Session signing secret: reads process.env or falls back to ephemeral in-memory random key
const SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const PRIMARY_GOOGLE_ADMIN_EMAIL = 'ngugimaina4@gmail.com';
const VALID_ROLES = new Set(['superadmin', 'partner', 'associate', 'editor']);
const VALID_PERMISSIONS = new Set(['appointments', 'messages', 'practice', 'blogs', 'team', 'admins']);

interface StoredAdmin {
  id: string;
  name: string;
  email: string;
  username: string;
  passwordHash?: string;
  role: 'superadmin' | 'partner' | 'associate' | 'editor';
  designation: string;
  permissions: string[];
  status: 'active' | 'suspended';
  avatarUrl?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

interface SessionPayload {
  id: string;
  name: string;
  email: string;
  username: string;
  role: 'superadmin' | 'partner' | 'associate' | 'editor';
  designation: string;
  permissions: string[];
  authMethod: 'google' | 'password';
  exp: number;
}

interface AuthenticatedRequest extends Request {
  admin?: SessionPayload;
}

// --- Security Helpers ---

function sanitizeLog(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\x00-\x1F\x7F]/g, ' ').trim().slice(0, maxLen);
}

function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  return trimmed.length >= 5 && trimmed.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, storedHash: string | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!safeEqualStrings(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// --- Confined Server Store Helpers ---

function resolveWritableDataDir(): string {
  for (const dir of [dataDir, fallbackDataDir]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try next directory
    }
  }
  return fallbackDataDir;
}

function getAdminsReadPath(): string | null {
  if (fs.existsSync(adminsFilePath) && adminsFilePath.startsWith(dataDir + path.sep)) {
    return adminsFilePath;
  }
  const tmpFile = path.resolve(fallbackDataDir, 'admins.json');
  if (fs.existsSync(tmpFile) && tmpFile.startsWith(fallbackDataDir + path.sep)) {
    return tmpFile;
  }
  return null;
}

function loadAdminsFromStore(): StoredAdmin[] {
  try {
    const filePath = getAdminsReadPath();
    if (!filePath) return [];
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAdminsToStore(admins: StoredAdmin[]) {
  const targetDir = resolveWritableDataDir();
  const targetPath = path.resolve(targetDir, 'admins.json');
  if (!targetPath.startsWith(targetDir + path.sep)) {
    throw new Error('Invalid store path');
  }
  fs.writeFileSync(targetPath, JSON.stringify(admins, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function stripSensitiveFields(admin: StoredAdmin) {
  const { passwordHash: _removed, ...safe } = admin;
  return safe;
}

function getFirebaseApiKey(): string {
  try {
    const raw = fs.readFileSync(firebaseConfigPath, 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
  } catch {
    return '';
  }
}

// --- Lightweight In-Memory Rate Limiter ---

function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(ip);

    if (!record || record.resetAt < now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (record.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    }

    record.count += 1;
    return next();
  };
}

// --- Auth Middleware ---

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }

  // Re-verify account status in store if backed by a stored record
  if (session.id !== 'env-admin' && session.id !== 'primary-google-admin') {
    const admins = loadAdminsFromStore();
    const current = admins.find(a => a.id === session.id);
    if (!current || current.status !== 'active') {
      return res.status(403).json({ error: 'Administrator account is no longer active.' });
    }
    session.role = current.role;
    session.permissions = current.permissions;
  }

  req.admin = session;
  return next();
}

function requireAdminManagementPermission(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const admin = req.admin;
  if (!admin) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (admin.role !== 'superadmin' && !admin.permissions.includes('admins')) {
    return res.status(403).json({ error: 'Forbidden: Managing Partner or Admin Management permission required.' });
  }
  return next();
}

function requireImageUploadPermission(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const admin = req.admin;
  if (!admin) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (
    admin.role !== 'superadmin' &&
    !admin.permissions.includes('team') &&
    !admin.permissions.includes('admins') &&
    !admin.permissions.includes('blogs')
  ) {
    return res.status(403).json({ error: 'Forbidden: Profile or content management permission required to upload images.' });
  }
  return next();
}

const primaryImagesDir = path.resolve(baseDir, 'images');
const fallbackImagesDir = path.resolve(os.tmpdir(), 'william-co-images');

function resolveWritableImagesDir(): string {
  for (const dir of [primaryImagesDir, fallbackImagesDir]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try fallback directory
    }
  }
  return fallbackImagesDir;
}

function detectImageExtension(buffer: Buffer): '.jpg' | '.png' | '.webp' | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  return null;
}

function isSafeProfileImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (trimmed.startsWith('/images/') && !trimmed.includes('..')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// --- Host Probe & Sensitive File Shield ---

const BLOCKED_EXACT_PATHS = new Set([
  '/server.ts',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/bun.lockb',
  '/tsconfig.json',
  '/vite.config.ts',
  '/metadata.json',
  '/firestore.rules',
  '/firebase-blueprint.json',
  '/firebase-applet-config.json',
  '/security_spec.md',
  '/walkthrough.md',
  '/setup',
  '/register',
  '/login',
  '/wp-login.php',
  '/xmlrpc.php',
]);

const BLOCKED_PREFIXES = [
  '/.env',
  '/.git',
  '/.hg',
  '/.svn',
  '/.vscode',
  '/.aistudio',
  '/scripts/',
  '/data/',
  '/setup/',
  '/livewire/',
  '/wp-admin',
  '/wp-content',
  '/wp-includes',
  '/phpmyadmin',
];

function scannerShieldMiddleware(req: Request, res: Response, next: NextFunction) {
  let decodedPath = req.path;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).type('text/plain').send('Bad Request');
  }

  const normalized = path.posix.normalize(decodedPath).toLowerCase();

  // Block path traversal attempts or dotfiles (e.g. /.env, /.git/config)
  if (normalized.includes('..') || /(^|\/)\.[^\/]+/.test(normalized)) {
    return res.status(404).type('text/plain').send('Not Found');
  }

  if (
    BLOCKED_EXACT_PATHS.has(normalized) ||
    BLOCKED_PREFIXES.some(prefix => normalized.startsWith(prefix)) ||
    /\.(php|asp|aspx|jsp|sql|bak|old|ini|log|yml|yaml|toml|sh|env)$/i.test(normalized)
  ) {
    return res.status(404).type('text/plain').send('Not Found');
  }

  return next();
}

async function createServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const runningUnderTsx = process.execArgv.join(' ').includes('tsx') || process.argv.join(' ').includes('tsx');
  const isProd = process.env.NODE_ENV === 'production' || (!runningUnderTsx && fs.existsSync(path.resolve(baseDir, 'dist/index.html')));

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security Headers on all responses
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // 1. Block automated scanner probes and sensitive repo files BEFORE Vite or static middlewares
  app.use(scannerShieldMiddleware);

  // 2. Serve public assets (including /robots.txt, /favicon.png, /images/*) cleanly before Vite catch-all
  app.use('/images', express.static(primaryImagesDir, { dotfiles: 'ignore' }));
  app.use('/images', express.static(fallbackImagesDir, { dotfiles: 'ignore' }));
  app.use('/images', express.static(path.resolve(baseDir, 'public/images'), { dotfiles: 'ignore' }));
  app.use(express.static(path.resolve(baseDir, 'public'), { dotfiles: 'ignore' }));

  const jsonParser = express.json({ limit: '16kb' });
  const publicFormLimiter = createRateLimiter(15 * 60 * 1000, 20);
  const authLimiter = createRateLimiter(15 * 60 * 1000, 30);

  // --- Public API Routes ---

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', firm: 'William & Co. Advocates' });
  });

  app.post('/api/contact', publicFormLimiter, jsonParser, (req, res) => {
    const { name, email, subject, message } = req.body || {};

    if (
      typeof name !== 'string' || !name.trim() || name.trim().length > 100 ||
      !isValidEmail(email) ||
      (subject !== undefined && (typeof subject !== 'string' || subject.trim().length > 200)) ||
      typeof message !== 'string' || !message.trim() || message.trim().length > 2000
    ) {
      return res.status(400).json({ success: false, error: 'Please provide valid contact details within allowed lengths.' });
    }

    console.log('[EMAIL SIMULATION] To: info@williamadvocates.co.ke');
    console.log(`Subject: New Contact Inquiry - ${sanitizeLog(subject || 'General Inquiry', 120)}`);
    console.log(`From: ${sanitizeLog(name, 80)} <${sanitizeLog(email, 100)}>`);
    console.log(`Message Length: ${message.trim().length} chars`);

    return res.status(200).json({ success: true, message: 'Inquiry received and email queued.' });
  });

  app.post('/api/appointment', publicFormLimiter, jsonParser, (req, res) => {
    const { clientName, clientEmail, clientPhone, date, time, message } = req.body || {};

    if (
      typeof clientName !== 'string' || !clientName.trim() || clientName.trim().length > 100 ||
      !isValidEmail(clientEmail) ||
      typeof date !== 'string' || !date.trim() || date.trim().length > 40 ||
      (clientPhone !== undefined && (typeof clientPhone !== 'string' || clientPhone.trim().length > 30)) ||
      (time !== undefined && (typeof time !== 'string' || time.trim().length > 30)) ||
      (message !== undefined && (typeof message !== 'string' || message.trim().length > 2000))
    ) {
      return res.status(400).json({ success: false, error: 'Please provide valid appointment details.' });
    }

    console.log('[EMAIL SIMULATION] To: info@williamadvocates.co.ke');
    console.log(`Subject: New Appointment Request - ${sanitizeLog(clientName, 80)}`);
    console.log(`Details: ${sanitizeLog(date, 30)} at ${sanitizeLog(time || 'TBD', 20)}`);
    console.log(`Contact: ${sanitizeLog(clientEmail, 100)} | ${sanitizeLog(clientPhone || 'N/A', 30)}`);

    return res.status(200).json({ success: true, message: 'Appointment request received and email queued.' });
  });

  // --- Admin Auth & Management API Routes ---

  app.use('/api/admin', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/admin/bootstrap-status', (_req, res) => {
    const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const storedAdmins = loadAdminsFromStore();
    const needsSetup = storedAdmins.length === 0;
    return res.json({ needsSetup, envPasscodeConfigured, adminCount: storedAdmins.length });
  });

  // One-time First-Run Admin Setup / Claim route (locks permanently once an admin is claimed)
  app.post('/api/admin/bootstrap', authLimiter, jsonParser, (req, res) => {
    const storedAdmins = loadAdminsFromStore();
    if (storedAdmins.length > 0) {
      return res.status(403).json({ error: 'Initial administrator account has already been claimed.' });
    }

    const { name, email, username, password } = req.body || {};
    if (
      typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120 ||
      !isValidEmail(email) ||
      typeof username !== 'string' || username.trim().length < 3 || username.trim().length > 50 ||
      typeof password !== 'string' || password.length < 8 || password.length > 128
    ) {
      return res.status(400).json({
        error: 'Provide a valid full name, email, username (3+ chars), and strong password (8+ chars).'
      });
    }

    const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
    if (cleanUsername.length < 3) {
      return res.status(400).json({ error: 'Username must contain at least 3 alphanumeric characters.' });
    }

    const firstAdmin: StoredAdmin = {
      id: `admin_${cleanUsername}_${crypto.randomBytes(4).toString('hex')}`,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      username: cleanUsername,
      passwordHash: hashPassword(password),
      role: 'superadmin',
      designation: 'Managing Partner (Super Admin)',
      permissions: ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins'],
      status: 'active',
      createdAt: new Date().toISOString(),
      createdBy: 'initial-setup'
    };

    saveAdminsToStore([firstAdmin]);

    const tokenPayload = {
      id: firstAdmin.id,
      name: firstAdmin.name,
      email: firstAdmin.email,
      username: firstAdmin.username,
      role: firstAdmin.role,
      designation: firstAdmin.designation,
      permissions: firstAdmin.permissions,
      authMethod: 'password' as const
    };

    return res.status(201).json({
      token: signSessionToken(tokenPayload),
      admin: tokenPayload
    });
  });

  // Server-verified Username & Password Login
  app.post('/api/admin/login', authLimiter, jsonParser, (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const cleanUser = username.trim().toLowerCase();

    // 1. Check process.env ADMIN_PASSCODE override if configured
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envUsername = (process.env.ADMIN_USERNAME?.trim() || 'admin').toLowerCase();
    if (envPasscode && cleanUser === envUsername && safeEqualStrings(password, envPasscode)) {
      const envPayload = {
        id: 'env-admin',
        name: 'Firm System Administrator',
        email: PRIMARY_GOOGLE_ADMIN_EMAIL,
        username: envUsername,
        role: 'superadmin' as const,
        designation: 'System Administrator',
        permissions: Array.from(VALID_PERMISSIONS),
        authMethod: 'password' as const
      };
      return res.json({ token: signSessionToken(envPayload), admin: envPayload });
    }

    // 2. Check scrypt-hashed stored admin accounts
    const storedAdmins = loadAdminsFromStore();
    const matched = storedAdmins.find(
      a => a.username.toLowerCase() === cleanUser || a.email.toLowerCase() === cleanUser
    );

    if (!matched || !verifyPasswordHash(password, matched.passwordHash)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    if (matched.status !== 'active') {
      return res.status(403).json({ error: 'This administrator account has been suspended.' });
    }

    const payload = {
      id: matched.id,
      name: matched.name,
      email: matched.email,
      username: matched.username,
      role: matched.role,
      designation: matched.designation,
      permissions: matched.permissions,
      authMethod: 'password' as const
    };

    return res.json({ token: signSessionToken(payload), admin: payload });
  });

  // Server-verified Google Firebase ID Token Exchange
  app.post('/api/admin/login/google', authLimiter, jsonParser, async (req, res) => {
    const { idToken } = req.body || {};
    if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
      return res.status(400).json({ error: 'Invalid authentication token.' });
    }

    const apiKey = getFirebaseApiKey();
    if (!apiKey) {
      return res.status(500).json({ error: 'Authentication configuration missing.' });
    }

    try {
      // Verify Firebase ID token authoritatively via fixed Google Identity Toolkit endpoint
      const verifyUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
      const verifyRes = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });

      if (!verifyRes.ok) {
        console.error('Identity Toolkit lookup failed with HTTP', verifyRes.status);
        return res.status(401).json({ error: 'Failed to verify Google authentication token.' });
      }

      const verifyData = await verifyRes.json() as { users?: Array<{ email?: string; emailVerified?: boolean; displayName?: string; localId?: string }> };
      const fbUser = verifyData.users?.[0];

      if (!fbUser || !fbUser.email || !fbUser.emailVerified) {
        return res.status(403).json({ error: 'A verified Google email address is required.' });
      }

      const email = fbUser.email.toLowerCase();
      const storedAdmins = loadAdminsFromStore();
      const matched = storedAdmins.find(a => a.email.toLowerCase() === email);

      if (matched && matched.status !== 'active') {
        return res.status(403).json({ error: 'This administrator account has been suspended.' });
      }

      if (!matched && email !== PRIMARY_GOOGLE_ADMIN_EMAIL) {
        return res.status(403).json({ error: 'This Google account is not registered as an authorized firm administrator.' });
      }

      const payload = matched
        ? {
            id: matched.id,
            name: matched.name,
            email: matched.email,
            username: matched.username,
            role: matched.role,
            designation: matched.designation,
            permissions: matched.permissions,
            authMethod: 'google' as const
          }
        : {
            id: 'primary-google-admin',
            name: fbUser.displayName || 'Managing Partner',
            email,
            username: email.split('@')[0],
            role: 'superadmin' as const,
            designation: 'Managing Partner',
            permissions: Array.from(VALID_PERMISSIONS),
            authMethod: 'google' as const
          };

      return res.json({ token: signSessionToken(payload), admin: payload });
    } catch (err) {
      console.error('Google token verification error:', sanitizeLog((err as Error)?.message));
      return res.status(500).json({ error: 'Authentication verification failed.' });
    }
  });

  app.get('/api/admin/me', requireAdmin, (req: AuthenticatedRequest, res) => {
    return res.json({ admin: req.admin });
  });

  // Upload Profile Image to /images/ (Authorized Admins)
  const uploadJsonParser = express.json({ limit: '8mb' });
  app.post('/api/admin/upload-image', requireAdmin, requireImageUploadPermission, uploadJsonParser, (req: AuthenticatedRequest, res) => {
    const { dataBase64, profileName, filename } = req.body || {};
    if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
      return res.status(400).json({ error: 'No image data provided.' });
    }

    // Strip optional data URI prefix
    const base64Payload = dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64Payload, 'base64');
    } catch {
      return res.status(400).json({ error: 'Invalid base64 image payload.' });
    }

    const maxBytes = 5 * 1024 * 1024; // 5 MB limit
    if (buffer.length === 0 || buffer.length > maxBytes) {
      return res.status(400).json({ error: 'Image must be between 1 byte and 5 MB.' });
    }

    // Verify actual image magic bytes (blocks SVG/HTML/executable uploads)
    const ext = detectImageExtension(buffer);
    if (!ext) {
      return res.status(400).json({ error: 'Unsupported file format. Only JPEG, PNG, and WebP images are allowed.' });
    }

    const rawBase = (typeof profileName === 'string' && profileName.trim())
      ? profileName
      : (typeof filename === 'string' ? path.parse(filename).name : 'profile');
    const cleanBase = rawBase
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'profile';

    const safeFileName = `${cleanBase}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}${ext}`;
    const imagesDir = resolveWritableImagesDir();

    const targetPath = path.resolve(imagesDir, safeFileName);
    if (!targetPath.startsWith(imagesDir + path.sep)) {
      return res.status(400).json({ error: 'Invalid destination path.' });
    }

    fs.writeFileSync(targetPath, buffer);
    const publicUrl = `/images/${safeFileName}`;
    return res.status(201).json({ success: true, url: publicUrl, filename: safeFileName });
  });

  // List Admin Accounts (Protected)
  app.get('/api/admin/accounts', requireAdmin, requireAdminManagementPermission, (_req, res) => {
    const admins = loadAdminsFromStore().map(stripSensitiveFields);
    return res.json({ admins });
  });

  // Create Admin Account (Protected)
  app.post('/api/admin/accounts', requireAdmin, requireAdminManagementPermission, jsonParser, (req: AuthenticatedRequest, res) => {
    const { name, email, username, password, role, designation, permissions, status, avatarUrl } = req.body || {};

    if (
      typeof name !== 'string' || !name.trim() || name.trim().length > 120 ||
      !isValidEmail(email) ||
      typeof username !== 'string' || !username.trim() || username.trim().length > 50 ||
      typeof role !== 'string' || !VALID_ROLES.has(role) ||
      (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8 || password.length > 128))
    ) {
      return res.status(400).json({ error: 'Invalid administrator fields. Passwords must be at least 8 characters.' });
    }

    const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
    if (cleanUsername.length < 3) {
      return res.status(400).json({ error: 'Username must be at least 3 valid characters.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const admins = loadAdminsFromStore();

    if (admins.some(a => a.username.toLowerCase() === cleanUsername)) {
      return res.status(409).json({ error: `Username "${cleanUsername}" is already in use.` });
    }
    if (admins.some(a => a.email.toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: `Email "${cleanEmail}" is already registered.` });
    }

    const cleanPermissions = Array.isArray(permissions)
      ? permissions.filter((p): p is string => typeof p === 'string' && VALID_PERMISSIONS.has(p))
      : [];

    const cleanAvatarUrl = isSafeProfileImageUrl(avatarUrl) ? avatarUrl.trim() : undefined;

    const newAdmin: StoredAdmin = {
      id: `admin_${cleanUsername}_${crypto.randomBytes(4).toString('hex')}`,
      name: name.trim(),
      email: cleanEmail,
      username: cleanUsername,
      passwordHash: password ? hashPassword(password) : undefined,
      role: role as StoredAdmin['role'],
      designation: typeof designation === 'string' && designation.trim() ? designation.trim().slice(0, 120) : role,
      permissions: cleanPermissions,
      status: status === 'suspended' ? 'suspended' : 'active',
      ...(cleanAvatarUrl ? { avatarUrl: cleanAvatarUrl } : {}),
      createdAt: new Date().toISOString(),
      createdBy: req.admin?.email || 'admin'
    };

    admins.unshift(newAdmin);
    saveAdminsToStore(admins);

    return res.status(201).json({ admin: stripSensitiveFields(newAdmin) });
  });

  // Update Admin Account (Protected)
  app.patch('/api/admin/accounts/:id', requireAdmin, requireAdminManagementPermission, jsonParser, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { name, email, username, password, role, designation, permissions, status, avatarUrl } = req.body || {};

    const admins = loadAdminsFromStore();
    const index = admins.findIndex(a => a.id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'Administrator account not found.' });
    }

    const existing = admins[index];

    if (email !== undefined && !isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }
    if (role !== undefined && (typeof role !== 'string' || !VALID_ROLES.has(role))) {
      return res.status(400).json({ error: 'Invalid role selected.' });
    }
    if (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8 || password.length > 128)) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    if (req.admin?.id === id && status === 'suspended') {
      return res.status(400).json({ error: 'You cannot suspend your own active account.' });
    }

    const cleanUsername = typeof username === 'string' && username.trim()
      ? username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '')
      : existing.username;

    if (cleanUsername.length < 3) {
      return res.status(400).json({ error: 'Username must be at least 3 valid characters.' });
    }

    if (admins.some(a => a.id !== id && a.username.toLowerCase() === cleanUsername)) {
      return res.status(409).json({ error: `Username "${cleanUsername}" is already in use.` });
    }

    const cleanPermissions = Array.isArray(permissions)
      ? permissions.filter((p): p is string => typeof p === 'string' && VALID_PERMISSIONS.has(p))
      : existing.permissions;

    const nextAvatarUrl =
      avatarUrl === ''
        ? undefined
        : isSafeProfileImageUrl(avatarUrl)
          ? avatarUrl.trim()
          : existing.avatarUrl;

    const updated: StoredAdmin = {
      ...existing,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : existing.name,
      email: typeof email === 'string' ? email.trim().toLowerCase() : existing.email,
      username: cleanUsername,
      role: (role as StoredAdmin['role']) || existing.role,
      designation: typeof designation === 'string' && designation.trim() ? designation.trim().slice(0, 120) : existing.designation,
      permissions: cleanPermissions,
      status: status === 'suspended' ? 'suspended' : status === 'active' ? 'active' : existing.status,
      passwordHash: password ? hashPassword(password) : existing.passwordHash,
      avatarUrl: nextAvatarUrl,
      updatedAt: new Date().toISOString()
    };

    admins[index] = updated;
    saveAdminsToStore(admins);

    return res.json({ admin: stripSensitiveFields(updated) });
  });

  // Delete Admin Account (Protected)
  app.delete('/api/admin/accounts/:id', requireAdmin, requireAdminManagementPermission, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (req.admin?.id === id) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }

    const admins = loadAdminsFromStore();
    const target = admins.find(a => a.id === id);
    if (!target) {
      return res.status(404).json({ error: 'Administrator account not found.' });
    }

    const activeSuperAdmins = admins.filter(a => a.id !== id && a.role === 'superadmin' && a.status === 'active');
    if (target.role === 'superadmin' && activeSuperAdmins.length === 0 && !process.env.ADMIN_PASSCODE) {
      return res.status(400).json({ error: 'Cannot delete the only remaining active Super Admin account.' });
    }

    const remaining = admins.filter(a => a.id !== id);
    saveAdminsToStore(remaining);
    return res.json({ success: true });
  });

  // Reject unknown /api/* paths as JSON 404 instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Always serialize /api errors as JSON rather than Express HTML error pages
  app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API route error:', sanitizeLog(err?.message));
    if (res.headersSent) return;
    return res.status(err?.status || 500).json({ error: 'Authentication or API server error.' });
  });

  // 3. Vite dev middleware or production static assets (after API & scanner shield)
  let vite: ViteDevServer | undefined;
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
  } else {
    app.use((await import('compression')).default());
    app.use(
      (await import('serve-static')).default(path.resolve(baseDir, 'dist'), {
        index: false,
      })
    );
  }

  // 4. Serve index.html for SPA routes
  app.use('*', async (req, res, next) => {
    const url = req.originalUrl;
    try {
      let template;
      if (!isProd && vite) {
        const indexHtml = fs.readFileSync(path.resolve(baseDir, 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, indexHtml);
      } else {
        template = fs.readFileSync(path.resolve(baseDir, 'dist/index.html'), 'utf-8');
      }
      res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
    } catch (e) {
      console.error('Error serving index.html:', sanitizeLog((e as Error)?.message));
      !isProd && vite?.ssrFixStacktrace(e as Error);
      next(e);
    }
  });

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
  });
}

createServer();
