// Tests the real server with a real database (vocabulaire_test, emptied at every run)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { isPublic } from '../server/images.ts';

const PORT = '5098';
const env = { ...process.env, DATABASE: 'vocabulaire_test', PORT, GEMINI_API_KEY: '' };
const sql = (query: string) => execFileSync('psql', ['-qAtd', 'vocabulaire_test', '-c', query], { encoding: 'utf8' }).trim();
let server: ReturnType<typeof spawn>;
let admin = '';
let ann = '';
let bob = '';

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const response = await fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, ...(await response.json().catch(() => ({}))) };
}
const as = (token: string) => ({ 'X-User-Token': token });
const asAdmin = () => ({ Authorization: `Bearer ${admin}` });
const words = (data: any) => data.words.map((word: any) => word.word);
const picture = async () =>
  `data:image/png;base64,${(await sharp({ create: { width: 2000, height: 10, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')}`;

before(async () => {
  sql('drop schema public cascade; create schema public');
  execFileSync('npx', ['tsx', 'server/admin-password.ts'], { env, input: 'admin password' });
  server = spawn('node', ['--import', 'tsx', 'server/index.ts'], { env, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  admin = (await call('POST', '/admin/login', { password: 'admin password' })).token;
  await call('POST', '/admin/users', { username: 'Ann', password: 'ann pw' }, asAdmin());
  await call('POST', '/admin/users', { username: 'Bob', password: 'bob pw' }, asAdmin());
  ann = (await call('POST', '/login?user=ann', { password: 'ann pw' })).token;
  bob = (await call('POST', '/login?user=BOB', { password: 'bob pw' })).token;
});
after(() => server.kill());

test('the first user is the primary one', async () => {
  const data = await call('GET', '/data');
  assert.equal(data.user.username, 'Ann');
  assert.equal(data.ttsLanguage, 'nl-NL');
  assert.equal((await call('GET', '/data?user=nobody')).primaryUser, 'Ann');
});

test('passwords', async () => {
  assert.equal((await call('POST', '/login?user=ann', { password: 'wrong' })).status, 403);
  for (const password of ['', 'admin']) {
    assert.equal((await call('POST', '/admin/login', { password })).status, 403);
  }
  assert.deepEqual((({ admin, user }) => ({ admin, user }))(await call('GET', '/session?user=ann', undefined, as(ann))), { admin: false, user: true });
  assert.equal((await call('GET', '/session?user=bob', undefined, as(ann))).user, false);
});

test('nobody can change words without logging in, or those of someone else', async () => {
  const [mine] = (await call('POST', '/words?user=ann', { word: 'Secret' }, as(ann))).words;
  const strangers: Record<string, string>[] = [{}, as(bob), { 'X-Master-Password': 'admin password' }, { Authorization: 'Bearer admin password' }];
  for (const headers of strangers) {
    assert.equal((await call('POST', '/words?user=ann', { word: 'x' }, headers)).status, 401);
    assert.equal((await call('GET', '/export?user=ann', undefined, headers)).status, 401);
    assert.equal((await call('GET', '/admin/data', undefined, headers)).status, 401);
  }
  assert.equal((await call('PUT', `/words/${mine.id}?user=bob`, { word: 'Hacked' }, as(bob))).status, 404);
  await call('POST', '/words/delete?user=bob', { ids: [mine.id] }, as(bob));
  assert.deepEqual(words(await call('GET', '/data?user=ann')), ['Secret']);
  await call('POST', '/words/delete?user=ann', { ids: [mine.id] }, asAdmin());
  assert.deepEqual(words(await call('GET', '/data?user=ann')), []);
});

test('add, edit, delete and undo', async () => {
  const added = await call('POST', '/words?user=ann', { word: ' Brood ', translation: 'bread', exampleSentences: ['Ik eet brood.', ''], lists: ['Food', 'All', 'food'] }, as(ann));
  const [word] = added.words;
  assert.equal(added.status, 201);
  assert.deepEqual([word.word, word.exampleSentences, word.lists, added.lists], ['Brood', ['Ik eet brood.'], ['Food'], ['Food']]);
  const edited = await call('PUT', `/words/${word.id}?user=ann`, { ...word, word: 'Broodje', lists: [] }, as(ann));
  assert.deepEqual([edited.words[0].word, edited.words[0].lists, edited.lists], ['Broodje', [], ['Food']]);
  assert.ok(edited.version > added.version);
  assert.equal((await call('GET', '/version?user=ann')).version, edited.version);
  assert.deepEqual(words(await call('POST', '/words/delete?user=ann', { ids: [word.id] }, as(ann))), []);
  const undone = await call('POST', '/import?user=ann', { mode: 'undo', words: edited.words }, as(ann));
  assert.deepEqual(undone.words[0], edited.words[0]);
  assert.equal((await call('POST', '/words?user=ann', { word: '  ' }, as(ann))).status, 400);
  await call('POST', '/words/delete?user=ann', { ids: [word.id] }, as(ann));
});

test('order', async () => {
  for (const word of ['1', '2', '3']) await call('POST', '/words?user=ann', { word }, as(ann));
  const { words: list } = await call('GET', '/data?user=ann');
  const ids = [list[2], list[0], list[1]].map((word) => word.id);
  assert.deepEqual(words(await call('POST', '/words/order?user=ann', { ids }, as(ann))), ['1', '3', '2']);
  assert.deepEqual(words(await call('POST', '/words?user=ann', { word: 'new' }, as(ann))), ['new', '1', '3', '2']);
});

test('lists', async () => {
  const { words: list } = await call('GET', '/data?user=ann');
  const ids = list.slice(0, 2).map((word: any) => word.id);
  await call('POST', '/lists?user=ann', { name: 'Hard' }, as(ann));
  let data = await call('POST', '/words/lists?user=ann', { ids, add: ['Hard', 'Easy'] }, as(ann));
  assert.deepEqual(data.words.map((word: any) => word.lists.length), [2, 2, 0, 0]);
  data = await call('POST', '/words/lists?user=ann', { ids: [ids[0]], remove: ['hard'] }, as(ann));
  assert.deepEqual(data.words[0].lists, ['Easy']);
  data = await call('PUT', '/lists?user=ann', { lists: ['Simple', 'Food'], allListName: 'Everything', renamed: { Easy: 'Simple' }, removed: ['Hard'] }, as(ann));
  assert.deepEqual([data.words[1].lists, data.lists, data.allListName], [['Simple'], ['Simple', 'Food'], 'Everything']);
});

test('pictures', async () => {
  const data = await call('POST', '/words?user=ann', { word: 'Rood', imageUrl: await picture() }, as(ann));
  const url = data.words[0].imageUrl;
  const response = await fetch(`http://127.0.0.1:${PORT}${url}`);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width, 1600);
  const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>')}`;
  assert.match((await call('PUT', '/avatar?user=ann', { image: svg }, as(ann))).user.avatarUrl, /\.png$/);
  assert.equal((await call('POST', '/words?user=ann', { word: 'x', imageUrl: 'data:image/png;base64,AAAA' }, as(ann))).status, 400);
  assert.equal((await call('GET', '/images/..%2F..%2Fpackage.json')).status, 404);
  assert.equal((await call('DELETE', '/avatar?user=ann', undefined, as(ann))).user.avatarUrl, null);
});

test('pictures are never fetched from this computer or the home network', async () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '172.20.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1']) assert.equal(isPublic(address), false, address);
  assert.equal(isPublic('1.1.1.1'), true);
  for (const host of ['localhost', '127.0.0.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]']) {
    const imageUrl = `http://${host}:${PORT}/api/health`;
    const data = await call('POST', '/words?user=ann', { word: 'Local', imageUrl }, as(ann));
    assert.equal(data.words[0].imageUrl, imageUrl); // not downloaded
    await call('POST', '/words/delete?user=ann', { ids: [data.words[0].id] }, as(ann));
  }
});

test('backup and restore of a user', async () => {
  const before = await call('GET', '/data?user=ann');
  const file = await call('GET', '/export?user=ann', undefined, as(ann));
  assert.match(file.words[0].imageUrl, /^data:image\/png/);
  const merged = await call('POST', '/import?user=ann', { ...file, mode: 'merge' }, as(ann));
  assert.equal(merged.added, 0);
  assert.equal(merged.words.length, before.words.length);
  // Into another account: it doesn't touch the first one
  const copy = await call('POST', '/import?user=bob', { ...file, words: file.words.map((w: any) => ({ ...w, userId: 'ann', id: before.words[0].id })), mode: 'replace' }, as(bob));
  assert.deepEqual([words(copy), copy.allListName], [words(before), 'Everything']);
  assert.deepEqual((await call('GET', '/data?user=ann')).words, merged.words);
  const csv = await call('POST', '/import?user=bob', { words: [{ word: 'rood' }, { word: 'Nieuw' }, { word: 'nieuw' }], mode: 'merge' }, as(bob));
  assert.equal(csv.added, 1);
});

test('settings belong to one user', async () => {
  const data = await call('PUT', '/settings?user=bob', { promptTemplate: 'Draw {word}', ttsLanguage: 'fr-FR' }, as(bob));
  assert.deepEqual([data.promptTemplate, data.ttsLanguage], ['Draw {word}', 'fr-FR']);
  assert.equal((await call('GET', '/data?user=ann')).ttsLanguage, 'nl-NL');
});

test('without a Gemini key', async () => {
  assert.equal((await call('POST', '/generate-image?user=ann', { prompt: 'x' }, as(ann))).status, 503);
  assert.equal((await call('POST', '/generate-image?user=ann', { prompt: 'x' })).status, 401);
});

test('full backup and restore', async () => {
  const file = await call('GET', '/admin/backup', undefined, asAdmin());
  assert.doesNotMatch(JSON.stringify(file), /\$2[aby]\$/); // no password hashes
  for (const user of file.users) user.isPrimary = false;
  file.users.push({ id: 'cas', username: 'Cas', isPrimary: true, customLists: ['L'] });
  file.words.push({ word: 'Van Cas', userId: 'cas' });
  const before = await call('GET', '/data?user=ann');
  const result = await call('POST', '/admin/restore', { ...file, mode: 'replace' }, asAdmin());
  assert.match(result.message, /Set a password for the new user/);
  assert.equal((await call('GET', '/data')).user.username, 'Cas');
  assert.deepEqual(words(await call('GET', '/data?user=ann')), words(before));
  assert.equal((await call('POST', '/login?user=cas', { password: 'admin password' })).status, 403);
  assert.equal((await call('POST', '/admin/restore', { words: [{ word: 'x', userId: 'ghost' }], mode: 'replace' }, asAdmin())).status, 400);
  assert.deepEqual(words(await call('GET', '/data?user=ann')), words(before)); // nothing was lost
});

test('users', async () => {
  assert.equal((await call('POST', '/admin/users', { username: 'ANN', password: 'x' }, asAdmin())).status, 400);
  assert.equal((await call('PUT', '/admin/users/bob', { username: 'Ann' }, asAdmin())).status, 400);
  await call('PUT', '/admin/users/bob', { username: 'Robert' }, asAdmin());
  assert.equal((await call('GET', '/data?user=robert')).user.id, 'bob');
  assert.equal((await call('DELETE', '/admin/users/cas', undefined, asAdmin())).status, 400);
  await call('POST', '/admin/users/ann/primary', undefined, asAdmin());
  assert.equal((await call('DELETE', '/admin/users/cas', undefined, asAdmin())).status, 200);
  assert.equal(sql("select count(*) from words where user_id = 'cas'"), '0');
  assert.doesNotMatch(JSON.stringify(await call('GET', '/admin/data', undefined, asAdmin())), /\$2[aby]\$/);
});

test('a new password logs out everywhere else', async () => {
  assert.equal((await call('PUT', '/password?user=ann', { currentPassword: 'wrong', newPassword: 'new pw' }, as(ann))).status, 403);
  const { token } = await call('PUT', '/password?user=ann', { currentPassword: 'ann pw', newPassword: 'new pw' }, as(ann));
  assert.equal((await call('GET', '/session?user=ann', undefined, as(ann))).user, false);
  assert.equal((await call('GET', '/session?user=ann', undefined, as(token))).user, true);
  await call('POST', '/logout', undefined, as(token));
  assert.equal((await call('GET', '/session?user=ann', undefined, as(token))).user, false);
});

test('unused pictures', async () => {
  sql("update images set created_at = now() - interval '2 days'");
  execFileSync('npx', ['tsx', '-e', "import('./server/images.ts').then(async (i) => { await i.removeUnusedImages(); process.exit() })"], { env });
  const used = Number(sql("select count(distinct image_url) from words where image_url like '/api/images/%'"));
  assert.equal(Number(sql('select count(*) from images')), used);
  assert.ok(used > 0);
});

test('guessing a password stops', async () => {
  let status = 0;
  for (let i = 0; i < 12; i++) status = (await call('POST', '/admin/login', { password: 'wrong' })).status;
  assert.equal(status, 429);
});
