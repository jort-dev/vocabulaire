import type { NextFunction, Request, Response } from 'express';

// An error with a message for the visitor
export class Problem extends Error {
  status: number;
  extra: object;
  constructor(status: number, message: string, extra: object = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function onError(error: any, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(error);
  const status = error instanceof Problem || error.expose ? (error.status ?? 500) : 500;
  if (status >= 500 && !(error instanceof Problem)) console.error(req.method, req.path, error);
  const message = status === 413 ? 'That is too large.' : status === 500 ? 'Something went wrong.' : error.message;
  res.status(status).json({ error: message, ...error.extra });
}

// At most `max` times per `minutes` for each key. Kept in memory: a restart starts over.
export function limiter(max: number, minutes: number) {
  const seen = new Map<string, { count: number; until: number }>();
  setInterval(() => {
    for (const [key, entry] of seen) if (entry.until < Date.now()) seen.delete(key);
  }, 60_000).unref();
  const get = (key: string) => {
    const entry = seen.get(key);
    return entry && entry.until > Date.now() ? entry : { count: 0, until: Date.now() + minutes * 60_000 };
  };
  return {
    check(key: string) {
      const entry = get(key);
      if (entry.count >= max) {
        const wait = Math.ceil((entry.until - Date.now()) / 60_000);
        throw new Problem(429, `Too many tries. Try again in ${wait} ${wait === 1 ? 'minute' : 'minutes'}.`);
      }
    },
    count(key: string) {
      const entry = get(key);
      seen.set(key, { ...entry, count: entry.count + 1 });
    },
  };
}

export const text = (value: unknown, max = 500): string =>
  typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, max) : '';

export const texts = (value: unknown, max = 500): string[] =>
  Array.isArray(value) ? value.map((item) => text(item, max)).filter(Boolean) : [];
