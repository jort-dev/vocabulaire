import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  checkAdminPassword, checkUserPassword, endSession, findUser, hashPassword, onlyAdmin, onlyOwner, requireUser, sessionOf,
  setAdminPassword, setUserPassword, startSession, type User,
} from './auth.ts';
import { backupAll, backupUser, makePrimary, restoreAll, restoreUser } from './backup.ts';
import { pool, rows, saveSetting, setting, setUp, transaction } from './db.ts';
import { generateImage, speak } from './google.ts';
import { limiter, onError, Problem, text } from './http.ts';
import { readImage, removeUnusedImages, saveImage, storeImage } from './images.ts';
import {
  addWord, change, changeWordLists, createList, DEFAULT_LANGUAGE, DEFAULT_PROMPT, deleteWords, editWord, everything, orderWords,
  publicUser, saveLists,
} from './words.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback'); // nginx
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob: https: http:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  next();
});

const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Large bodies are only read after the login check
const small = express.json({ limit: '100kb' });
const picture = express.json({ limit: '40mb' });
const backup = express.json({ limit: '150mb' });

const speechLimit = limiter(60, 1);
const imageLimit = limiter(60, 60);

/* For everyone */

api.get('/health', async (req, res) => {
  await pool.query('select 1');
  res.json({ ok: true });
});

api.get('/data', async (req, res) => {
  res.json(await everything((await requireUser(req.query.user)).id));
});

api.get('/version', async (req, res) => {
  res.json({ version: (await requireUser(req.query.user)).version });
});

api.get('/images/:name', async (req, res) => {
  const image = await readImage(req.params.name);
  if (!image) throw new Problem(404, 'This picture does not exist.');
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(image.mime).send(image.data);
});

api.get('/tts', async (req, res) => {
  const words = text(req.query.text, 200);
  const language = text(req.query.lang, 10) || (await setting('tts_language')) || DEFAULT_LANGUAGE;
  if (!words || !/^[a-z]{2}(-[a-z]{2})?$/i.test(language)) throw new Problem(400, 'Nothing to say.');
  speechLimit.check(req.ip!);
  speechLimit.count(req.ip!);
  const audio = await speak(words, language);
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(audio.mime).send(audio.data);
});

/* Logging in */

api.post('/login', small, async (req, res) => {
  const user = await requireUser(req.query.user);
  await checkUserPassword(req, user, req.body?.password);
  res.json({ token: await startSession(user.id) });
});

api.post('/admin/login', small, async (req, res) => {
  await checkAdminPassword(req, req.body?.password);
  res.json({ token: await startSession(null) });
});

api.get('/session', async (req, res) => {
  const [session, user] = await Promise.all([sessionOf(req), findUser(req.query.user)]);
  res.json({ admin: session.admin, user: user !== undefined && session.users.includes(user.id) });
});

api.post('/logout', async (req, res) => {
  await endSession(req);
  res.json({});
});

/* For the user (?user=) and the admin */

const mine = (res: express.Response): User => res.locals.user;

api.post('/words', onlyOwner, picture, async (req, res) => {
  res.status(201).json(await addWord(mine(res).id, req.body));
});

api.put('/words/:id', onlyOwner, picture, async (req, res) => {
  res.json(await editWord(mine(res).id, String(req.params.id), req.body));
});

api.post('/words/delete', onlyOwner, backup, async (req, res) => {
  res.json(await deleteWords(mine(res).id, req.body?.ids));
});

api.post('/words/order', onlyOwner, backup, async (req, res) => {
  res.json(await orderWords(mine(res).id, req.body?.ids));
});

api.post('/words/lists', onlyOwner, backup, async (req, res) => {
  res.json(await changeWordLists(mine(res).id, req.body));
});

api.post('/lists', onlyOwner, small, async (req, res) => {
  res.status(201).json(await createList(mine(res).id, req.body));
});

api.put('/lists', onlyOwner, small, async (req, res) => {
  res.json(await saveLists(mine(res).id, req.body));
});

api.put('/settings', onlyOwner, small, async (req, res) => {
  const prompt = text(req.body?.promptTemplate, 5000) || null;
  const language = text(req.body?.ttsLanguage, 10) || null;
  res.json(
    await change(mine(res).id, (db) =>
      db.query('update users set prompt_template = coalesce($2, prompt_template), tts_language = coalesce($3, tts_language) where id = $1', [
        mine(res).id, prompt, language,
      ]),
    ),
  );
});

api.put('/avatar', onlyOwner, picture, async (req, res) => {
  const avatar = await storeImage(req.body?.image);
  if (!avatar) throw new Problem(400, 'Choose a picture.');
  res.json(await change(mine(res).id, (db) => db.query('update users set avatar_url = $2 where id = $1', [mine(res).id, avatar])));
});

api.delete('/avatar', onlyOwner, async (req, res) => {
  res.json(await change(mine(res).id, (db) => db.query('update users set avatar_url = null where id = $1', [mine(res).id])));
});

api.put('/password', onlyOwner, small, async (req, res) => {
  const password = text(req.body?.newPassword);
  if (password.length < 3) throw new Problem(400, 'Use at least 3 characters.');
  if (!res.locals.admin) await checkUserPassword(req, mine(res), req.body?.currentPassword);
  await setUserPassword(pool, mine(res).id, password);
  res.json({ token: await startSession(mine(res).id) });
});

api.post('/generate-image', onlyOwner, small, async (req, res) => {
  const prompt = text(req.body?.prompt, 5000);
  if (!prompt) throw new Problem(400, 'Enter a word first.');
  imageLimit.check(mine(res).id);
  imageLimit.count(mine(res).id);
  res.json({ imageUrl: await saveImage(await generateImage(prompt)) });
});

api.get('/export', onlyOwner, (req, res) => backupUser(res, mine(res)));

api.post('/import', onlyOwner, backup, async (req, res) => {
  res.json(await restoreUser(mine(res), req.body));
});

/* For the admin */

const admin = express.Router();
api.use('/admin', onlyAdmin, admin);

const userById = async (id: string) => {
  const [user] = await rows<User>(pool, 'select * from users where id = $1', [id]);
  if (!user) throw new Problem(404, 'This user does not exist.');
  return user;
};

async function checkName(username: string, id: string) {
  if (!username) throw new Problem(400, 'Enter a username.');
  const [taken] = await rows(pool, 'select from users where (lower(username) = lower($1) or id = lower($1)) and id <> $2', [username, id]);
  if (taken) throw new Problem(400, `User "${username}" already exists.`);
}

admin.get('/data', async (req, res) => {
  const users = await rows<User & { words: number }>(
    pool,
    'select users.*, (select count(*) from words where user_id = users.id) as words from users order by lower(username)',
  );
  res.json({
    users: users.map((user) => ({ ...publicUser(user), wordCount: user.words, hasPassword: user.password_hash !== null })),
    promptTemplate: (await setting('prompt_template')) ?? DEFAULT_PROMPT,
    builtInPromptTemplate: DEFAULT_PROMPT,
  });
});

admin.post('/users', small, async (req, res) => {
  const username = text(req.body?.username, 60);
  const password = text(req.body?.password);
  await checkName(username, '');
  if (!password) throw new Problem(400, 'Enter a password.');
  await pool.query(
    'insert into users (id, username, password_hash, is_primary) values ($1, $2, $3, not exists (select from users))',
    [username.toLowerCase(), username, await hashPassword(password)],
  );
  res.status(201).json({});
});

admin.put('/users/:id', small, async (req, res) => {
  const user = await userById(String(req.params.id));
  const username = text(req.body?.username, 60);
  const password = text(req.body?.password);
  await checkName(username, user.id);
  await transaction(async (db) => {
    await db.query('update users set username = $2, version = version + 1 where id = $1', [user.id, username]);
    if (password) await setUserPassword(db, user.id, password);
  });
  res.json({});
});

admin.post('/users/:id/primary', async (req, res) => {
  const user = await userById(String(req.params.id));
  await transaction((db) => makePrimary(db, user.id));
  res.json({});
});

admin.delete('/users/:id', async (req, res) => {
  const user = await userById(String(req.params.id));
  if (user.is_primary) throw new Problem(400, 'Make another user the primary one first.');
  await pool.query('delete from users where id = $1', [user.id]);
  res.json({});
});

admin.put('/password', small, async (req, res) => {
  const password = text(req.body?.password);
  if (!password) throw new Problem(400, 'Enter a password.');
  await setAdminPassword(password);
  res.json({ token: await startSession(null) });
});

admin.put('/prompt', small, async (req, res) => {
  const prompt = text(req.body?.promptTemplate, 5000);
  if (!prompt) throw new Problem(400, 'Enter a prompt.');
  await saveSetting(pool, 'prompt_template', prompt);
  res.json({});
});

admin.get('/backup', (req, res) => backupAll(res));

admin.post('/restore', backup, async (req, res) => {
  res.json({ message: await restoreAll(req.body) });
});

api.use(() => {
  throw new Problem(404, 'Not found.');
});

/* The page itself */

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
app.use('/assets', express.static(`${dist}assets`, { immutable: true, maxAge: '1y', fallthrough: false }));
app.use(express.static(dist, { index: false, maxAge: '1h' }));
app.get(['/', '/admin'], (req, res) => res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: dist }));
app.use((req, res) => res.redirect('/'));
app.use(onError);

await setUp();
const cleanUp = () => removeUnusedImages().catch((error) => console.error('Cleaning up failed:', error.message));
cleanUp();
setInterval(cleanUp, 24 * 3600_000).unref();

const port = Number(process.env.PORT ?? 5081);
const server = app.listen(port, '127.0.0.1', (error) => {
  if (error) throw error; // for example when the port is taken
  console.log(`Vocabulaire on http://127.0.0.1:${port}`);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit()));
    server.closeIdleConnections();
    setTimeout(() => process.exit(), 5000).unref();
  });
}
