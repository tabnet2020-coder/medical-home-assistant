import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

/**
 * Adds standard HTTP security headers to all server responses.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
}

/**
 * Extracts normalized client IP from proxy headers or socket.
 */
export function extractClientIp(req: Request): string {
  const rawIp = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
  return rawIp.split(',')[0].trim();
}

/**
 * Lightweight in-memory sliding-window rate limiter.
 */
export function createRateLimiter(windowMs: number, maxRequests: number, messageAr: string) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = extractClientIp(req);
    const now = Date.now();
    const timestamps = (hits.get(ip) || []).filter(t => now - t < windowMs);

    if (timestamps.length >= maxRequests) {
      return res.status(429).json({ error: messageAr });
    }

    timestamps.push(now);
    hits.set(ip, timestamps);

    if (hits.size > 5000) {
      for (const [key, value] of hits.entries()) {
        if (value.every(t => now - t >= windowMs)) {
          hits.delete(key);
        }
      }
    }

    next();
  };
}

export const aiRateLimiter = createRateLimiter(
  15 * 60 * 1000,
  30,
  'تم تجاوز الحد المسموح به من طلبات التحليل مؤقتاً. يرجى الانتظار بضع دقائق والمحاولة مجدداً.'
);

export const adminAuthRateLimiter = createRateLimiter(
  15 * 60 * 1000,
  10,
  'تم تجاوز عدد محاولات الدخول المسموح بها. يرجى الانتظار 15 دقيقة قبل المحاولة مجدداً.'
);

export function hashIp(ip: string): string {
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

export function maskIp(ip: string): string {
  const clean = ip.startsWith('::ffff:') ? ip.replace('::ffff:', '') : ip;
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  }
  if (clean.includes(':')) {
    const parts = clean.split(':');
    return `${parts.slice(0, 2).join(':')}:xxxx`;
  }
  return 'hidden';
}

export function timingSafeCompare(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
