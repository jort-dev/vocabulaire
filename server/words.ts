import { randomBytes } from 'node:crypto';
import { type User } from './auth.ts';
import { pool, rows, setting, transaction, type Db } from './db.ts';
import { Problem, text, texts } from './http.ts';
import { storeImage } from './images.ts';

export const DEFAULT_PROMPT =
  "Generate a clear visual image, showing the meaning of the word '{word}'. The translation is defined as '{translation}'.";
export const DEFAULT_LANGUAGE = 'nl-NL';

export interface WordRow {
  id: string;
  user_id: string;
  word: string;
  translation: string | null;
  example_sentences: string[];
  image_url: string | null;
  lists: string[];
  created_at: number;
  updated_at: number | null;
}

export const wordsOf = (db: Db, userId: string) =>
  rows<WordRow>(db, 'select * from words where user_id = $1 order by created_at desc, id desc', [userId]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Trimmed, no doubles, and without "All": that's the main list
export function listNames(value: unknown): string[] {
  const names: string[] = [];
  for (const name of texts(value, 60)) {
    if (!same(name, 'all') && !names.some((other) => same(other, name))) names.push(name);
  }
  return names;
}

export const publicUser = (user: User) => ({
  id: user.id,
  username: user.username,
  avatarUrl: user.avatar_url,
  isPrimary: user.is_primary,
});

// Everything the page needs. Every change returns this too, so the page always shows what's in the database.
export async function everything(userId: string) {
  const [[user], [primary], words, prompt, language] = await Promise.all([
    rows<User>(pool, 'select * from users where id = $1', [userId]),
    rows<User>(pool, 'select * from users where is_primary'),
    wordsOf(pool, userId),
    setting('prompt_template'),
    setting('tts_language'),
  ]);
  if (!user) throw new Problem(404, 'This user does not exist.', { primaryUser: primary?.username });
  return {
    user: publicUser(user),
    primaryUser: primary?.username,
    words: words.map((word) => ({
      id: word.id,
      word: word.word,
      translation: word.translation ?? '',
      exampleSentences: word.example_sentences,
      imageUrl: word.image_url ?? '',
      lists: word.lists,
      createdAt: word.created_at,
      updatedAt: word.updated_at,
    })),
    lists: listNames([...user.custom_lists, ...words.flatMap((word) => word.lists)]),
    allListName: user.all_list_name,
    promptTemplate: user.prompt_template ?? prompt ?? DEFAULT_PROMPT,
    defaultPromptTemplate: prompt ?? DEFAULT_PROMPT,
    ttsLanguage: user.tts_language ?? language ?? DEFAULT_LANGUAGE,
    version: user.version,
  };
}

// Runs a change to someone's data and lets their open pages know
export async function change(userId: string, work: (db: Db) => Promise<unknown>) {
  await transaction(async (db) => {
    // Also a lock: changes of the same user wait for each other
    await db.query('update users set version = greatest(version + 1, $2) where id = $1', [userId, Date.now()]);
    await work(db);
  });
  return everything(userId);
}

export const newId = () => `word-${Date.now()}-${randomBytes(6).toString('hex')}`;

const addLists = (db: Db, userId: string, names: string[]) =>
  rows<User>(db, 'select * from users where id = $1', [userId]).then(([user]) =>
    db.query('update users set custom_lists = $2 where id = $1', [userId, listNames([...user.custom_lists, ...names])]),
  );

async function wordFrom(body: any) {
  const word = text(body?.word);
  if (!word) throw new Problem(400, 'Enter a word.');
  return {
    word,
    translation: text(body.translation, 2000) || null,
    exampleSentences: texts(body.exampleSentences, 2000),
    imageUrl: await storeImage(body.imageUrl),
    lists: listNames(body.lists),
  };
}

export async function addWord(userId: string, body: unknown) {
  const word = await wordFrom(body);
  return change(userId, async (db) => {
    await db.query(
      `insert into words (id, user_id, word, translation, example_sentences, image_url, lists, created_at)
       select $1, $2, $3, $4, $5, $6, $7, greatest($8, coalesce(max(created_at) + 1, 0)) from words where user_id = $2`,
      [newId(), userId, word.word, word.translation, word.exampleSentences, word.imageUrl, word.lists, Date.now()],
    );
    await addLists(db, userId, word.lists);
  });
}

export async function editWord(userId: string, id: string, body: unknown) {
  const word = await wordFrom(body);
  return change(userId, async (db) => {
    const { rowCount } = await db.query(
      `update words set word = $3, translation = $4, example_sentences = $5, image_url = $6, lists = $7, updated_at = $8
       where id = $1 and user_id = $2`,
      [id, userId, word.word, word.translation, word.exampleSentences, word.imageUrl, word.lists, Date.now()],
    );
    if (!rowCount) throw new Problem(404, 'This word does not exist anymore.');
    await addLists(db, userId, word.lists);
  });
}

export const deleteWords = (userId: string, ids: unknown) =>
  change(userId, (db) => db.query('delete from words where user_id = $1 and id = any($2)', [userId, texts(ids)]));

// The order is the creation time, so the words swap times. New words still come first.
export const orderWords = (userId: string, ids: unknown) =>
  change(userId, async (db) => {
    const words = await wordsOf(db, userId);
    const wanted = texts(ids);
    const place = new Map(wanted.map((id, index) => [id, index]));
    // Words the page didn't know about yet stay at the top
    const ordered = [...words].sort((a, b) => (place.get(a.id) ?? -1) - (place.get(b.id) ?? -1));
    const times = words.map((word) => word.created_at);
    for (let i = 1; i < times.length; i++) times[i] = Math.min(times[i], times[i - 1] - 1);
    await db.query(
      'update words set created_at = new.time from unnest($2::text[], $3::bigint[]) as new (id, time) where words.id = new.id and user_id = $1',
      [userId, ordered.map((word) => word.id), times],
    );
  });

export const changeWordLists = (userId: string, body: any) =>
  change(userId, async (db) => {
    const ids = new Set(texts(body?.ids));
    const add = listNames(body?.add);
    const remove = listNames(body?.remove);
    for (const word of await wordsOf(db, userId)) {
      if (!ids.has(word.id)) continue;
      const kept = word.lists.filter((name) => !remove.some((other) => same(other, name)));
      await db.query('update words set lists = $2, updated_at = $3 where id = $1', [word.id, listNames([...kept, ...add]), Date.now()]);
    }
    await addLists(db, userId, add);
  });

export async function createList(userId: string, body: any) {
  const [name] = listNames([body?.name]);
  if (!name) throw new Problem(400, 'Choose another name.');
  return change(userId, (db) => addLists(db, userId, [name]));
}

// The order, new names and removed lists, all at once
export const saveLists = (userId: string, body: any) =>
  change(userId, async (db) => {
    const removed = listNames(body?.removed);
    const renamed = new Map<string, string>();
    for (const [from, to] of Object.entries(body?.renamed ?? {})) {
      const [name] = listNames([to]);
      if (name) renamed.set(from.trim().toLowerCase(), name);
    }
    if (removed.length || renamed.size) {
      for (const word of await wordsOf(db, userId)) {
        const lists = listNames(
          word.lists.filter((name) => !removed.some((other) => same(other, name))).map((name) => renamed.get(name.toLowerCase()) ?? name),
        );
        if (lists.join('\n') !== word.lists.join('\n')) {
          await db.query('update words set lists = $2, updated_at = $3 where id = $1', [word.id, lists, Date.now()]);
        }
      }
    }
    await db.query('update users set custom_lists = $2, all_list_name = $3 where id = $1', [
      userId,
      listNames(body?.lists),
      text(body?.allListName, 60) || 'All',
    ]);
  });
