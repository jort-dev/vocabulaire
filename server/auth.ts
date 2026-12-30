import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { pool, rows, saveSetting, setting, transaction, type Db } from './db.ts';
import { limiter, Problem, text } from './http.ts';

export interface User {
  id: string;
  username: string;
  password_hash: string | null;
  avatar_url: string | null;
  is_primary: boolean;
  prompt_template: string | null;
  tts_language: string | null;
  custom_lists: string[];
  all_list_name: string;
  version: number;
}

const DAYS = 90;
const guesses = limiter(10, 15); // per address
const allGuesses = limiter(300, 15); // per account, from everywhere

const hashToken = (token: string) => createHash('sha256').update(token).digest();
export const hashPassword = (password: string) => bcrypt.hash(password, 11);

// ?user= is an id or a username. Without it: the primary user.
export async function findUser(name: unknown): Promise<User | undefined> {
  const wanted = text(name, 100).toLowerCase();
  const [user] = wanted
    ? await rows<User>(pool, 'select * from users where id = $1 or lower(username) = $1 order by id = $1 desc limit 1', [wanted])
    : await rows<User>(pool, 'select * from users order by is_primary desc, id limit 1');
  return user;
}

export async function requireUser(name: unknown): Promise<User> {
  const user = await findUser(name);
  if (user) return user;
  const primary = await findUser('');
  throw new Problem(404, 'This user does not exist.', { primaryUser: primary?.username });
}

export async function startSession(userId: string | null): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await pool.query('delete from sessions where expires_at < now()');
  await pool.query(`insert into sessions values ($1, $2, now() + interval '${DAYS} days')`, [hashToken(token), userId]);
  return token;
}

// An admin token comes in `Authorization: Bearer`, the token of a user in `X-User-Token`
function tokens(req: Request) {
  const bearer = req.headers.authorization?.replace(/^Bearer /, '');
  return [bearer, req.get('x-user-token')].filter((token) => token !== undefined).map(hashToken);
}

export async function sessionOf(req: Request): Promise<{ admin: boolean; users: string[] }> {
  const found = await rows<{ user_id: string | null }>(
    pool,
    'select user_id from sessions where token_hash = any($1) and expires_at > now()',
    [tokens(req)],
  );
  return {
    admin: found.some((session) => session.user_id === null),
    users: found.flatMap((session) => session.user_id ?? []),
  };
}

export async function endSession(req: Request): Promise<void> {
  await pool.query('delete from sessions where token_hash = any($1)', [tokens(req)]);
}

export async function onlyAdmin(req: Request, res: Response, next: NextFunction) {
  if (!(await sessionOf(req)).admin) throw new Problem(401, 'Log in as admin first.');
  next();
}

// For everything that changes something: only the user themselves and the admin
export async function onlyOwner(req: Request, res: Response, next: NextFunction) {
  const [user, session] = await Promise.all([requireUser(req.query.user), sessionOf(req)]);
  if (!session.admin && !session.users.includes(user.id)) throw new Problem(401, 'Log in first.');
  res.locals.user = user;
  res.locals.admin = session.admin;
  next();
}

async function guess(req: Request, account: string, password: unknown, hash: string | null | undefined) {
  const address = req.ip ?? '';
  guesses.check(address);
  allGuesses.check(account);
  if (hash && (await bcrypt.compare(text(password), hash))) return;
  guesses.count(address);
  allGuesses.count(account);
  throw new Problem(403, 'Incorrect password.');
}

export const checkUserPassword = (req: Request, user: User, password: unknown) =>
  guess(req, `user ${user.id}`, password, user.password_hash);

export const checkAdminPassword = async (req: Request, password: unknown) =>
  guess(req, 'admin', password, await setting('admin_password_hash'));

// Also logs out everywhere else
export async function setUserPassword(db: Db, userId: string, password: string): Promise<void> {
  await db.query('update users set password_hash = $2 where id = $1', [userId, await hashPassword(password)]);
  await db.query('delete from sessions where user_id = $1', [userId]);
}

export async function setAdminPassword(password: string): Promise<void> {
  const hash = await hashPassword(password);
  await transaction(async (db) => {
    await saveSetting(db, 'admin_password_hash', hash);
    await db.query('delete from sessions where user_id is null');
  });
}
