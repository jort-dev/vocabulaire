import type { Response } from 'express';
import type { User } from './auth.ts';
import { pool, rows, saveSetting, setting, transaction, type Db } from './db.ts';
import { Problem, text, texts } from './http.ts';
import { imageAsDataUrl, storeImage } from './images.ts';
import { change, DEFAULT_LANGUAGE, DEFAULT_PROMPT, listNames, newId, wordsOf, type WordRow } from './words.ts';

// Backups contain all pictures, so they're sent piece by piece instead of built in memory
async function send(res: Response, name: string, start: object, words: WordRow[], extra: (word: WordRow) => object = () => ({})) {
  res.attachment(`vocabulaire-${name}-${new Date().toISOString().slice(0, 10)}.json`).type('json');
  res.write(`${JSON.stringify(start, null, 2).slice(0, -2)},\n  "words": [`);
  for (const [index, word] of words.entries()) {
    const item = {
      order: index + 1,
      ...extra(word),
      word: word.word,
      translation: word.translation ?? '',
      exampleSentences: word.example_sentences,
      imageUrl: await imageAsDataUrl(word.image_url),
      lists: word.lists,
      createdAt: word.created_at,
      updatedAt: word.updated_at,
    };
    const ready = res.write(`${index ? ',' : ''}\n${JSON.stringify(item)}`);
    if (!ready && !res.destroyed) await new Promise((resolve) => res.once('drain', resolve).once('close', resolve));
    if (res.destroyed) return;
  }
  res.end('\n]}\n');
}

export async function backupUser(res: Response, user: User) {
  const start = {
    user: user.username,
    profilePicture: await imageAsDataUrl(user.avatar_url),
    promptTemplate: user.prompt_template ?? (await setting('prompt_template')) ?? DEFAULT_PROMPT,
    ttsLanguage: user.tts_language ?? (await setting('tts_language')) ?? DEFAULT_LANGUAGE,
    customLists: user.custom_lists,
    allListName: user.all_list_name,
  };
  await send(res, `${user.id.replace(/[^\w-]/g, '_')}-backup`, start, await wordsOf(pool, user.id));
}

// Without passwords
export async function backupAll(res: Response) {
  const users = await rows<User>(pool, 'select * from users order by id');
  const start = {
    scope: 'full_database',
    version: '1.0',
    exportedAt: Date.now(),
    config: {
      promptTemplate: (await setting('prompt_template')) ?? DEFAULT_PROMPT,
      ttsLanguage: (await setting('tts_language')) ?? DEFAULT_LANGUAGE,
    },
    users: await Promise.all(
      users.map(async (user) => ({
        id: user.id,
        username: user.username,
        avatarUrl: await imageAsDataUrl(user.avatar_url),
        isPrimary: user.is_primary,
        promptTemplate: user.prompt_template,
        ttsLanguage: user.tts_language,
        customLists: user.custom_lists,
        allListName: user.all_list_name,
      })),
    ),
  };
  const words = await rows<WordRow>(pool, 'select * from words order by created_at desc, id desc');
  await send(res, 'full-backup', start, words, (word) => ({ id: word.id, userId: word.user_id }));
}

type Item = Omit<WordRow, 'user_id'>;

async function readItems(value: unknown): Promise<{ item: Item; userId: string }[]> {
  if (!Array.isArray(value)) throw new Problem(400, 'This is not a backup.');
  const valid = value.filter((item) => text(item?.word));
  if (!valid.length) throw new Problem(400, 'There are no words in it.');
  if (valid.every((item) => typeof item.order === 'number')) valid.sort((a, b) => a.order - b.order);
  const now = Date.now();
  const items = [];
  for (const [index, item] of valid.entries()) {
    items.push({
      userId: text(item.userId, 100).toLowerCase(),
      item: {
        id: text(item.id, 100) || newId(),
        word: text(item.word),
        translation: text(item.translation, 2000) || null,
        example_sentences: texts(item.exampleSentences ?? [item.exampleSentence], 2000),
        image_url: await storeImage(item.imageUrl).catch(() => null), // one broken picture shouldn't stop the rest
        lists: listNames(item.lists),
        created_at: Number.isSafeInteger(item.createdAt) ? item.createdAt : now - index,
        updated_at: Number.isSafeInteger(item.updatedAt) ? item.updatedAt : null,
      },
    });
  }
  return items;
}

async function insert(db: Db, userId: string, item: Item) {
  // An id that's already in use, for example by another user, gets a new one
  const [taken] = await rows(db, 'select from words where id = $1', [item.id]);
  await db.query('insert into words values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
    taken ? newId() : item.id, userId, item.word, item.translation, item.example_sentences, item.image_url, item.lists,
    item.created_at, item.updated_at,
  ]);
}

// merge: only words that aren't there yet. replace: throws away the old words first. undo: puts deleted words back.
async function insertAll(db: Db, userId: string, items: Item[], mode: string) {
  if (mode === 'replace') await db.query('delete from words where user_id = $1', [userId]);
  const existing = await wordsOf(db, userId);
  const known = new Set(mode === 'undo' ? existing.map((word) => word.id) : existing.map((word) => word.word.toLowerCase()));
  let added = 0;
  for (const item of items) {
    const key = mode === 'undo' ? item.id : item.word.toLowerCase();
    if (mode !== 'replace' && known.has(key)) continue;
    known.add(key);
    await insert(db, userId, item);
    added++;
  }
  return added;
}

export async function restoreUser(user: User, body: any) {
  const mode = ['replace', 'undo'].includes(body?.mode) ? body.mode : 'merge';
  const items = (await readItems(body?.words)).map(({ item }) => item);
  const avatar = await storeImage(body.profilePicture).catch(() => null);
  let added = 0;
  const data = await change(user.id, async (db) => {
    added = await insertAll(db, user.id, items, mode);
    await db.query(
      `update users set prompt_template = coalesce($2, prompt_template), tts_language = coalesce($3, tts_language),
        avatar_url = coalesce($4, avatar_url), custom_lists = $5, all_list_name = coalesce($6, all_list_name) where id = $1`,
      [
        user.id,
        text(body.promptTemplate, 5000) || null,
        text(body.ttsLanguage, 20) || null,
        avatar,
        listNames([...user.custom_lists, ...texts(body.customLists)]),
        text(body.allListName, 60) || null,
      ],
    );
  });
  return { ...data, added };
}

export async function restoreAll(body: any): Promise<string> {
  const replace = body?.mode === 'replace';
  const items = await readItems(body?.words);
  const users: any[] = Array.isArray(body.users) ? body.users.filter((user: any) => text(user?.username, 100)) : [];
  const avatars = await Promise.all(users.map((user) => storeImage(user.avatarUrl).catch(() => null)));
  let added = 0;
  let created = 0;

  await transaction(async (db) => {
    await db.query('lock table users, words in exclusive mode');
    for (const [index, user] of users.entries()) {
      const username = text(user.username, 100);
      const id = (text(user.id, 100) || username).toLowerCase();
      const [clash] = await rows(db, 'select from users where lower(username) = lower($1) and id <> $2', [username, id]);
      if (clash) throw new Problem(400, `There is already another user called "${username}".`);
      const { rowCount } = await db.query(
        `update users set username = $2, avatar_url = coalesce($3, avatar_url), prompt_template = coalesce($4, prompt_template),
          tts_language = coalesce($5, tts_language), custom_lists = $6, all_list_name = coalesce($7, all_list_name) where id = $1`,
        [id, username, avatars[index], text(user.promptTemplate, 5000) || null, text(user.ttsLanguage, 20) || null,
          listNames(user.customLists), text(user.allListName, 60) || null],
      );
      if (rowCount) continue;
      created++;
      await db.query(
        `insert into users (id, username, avatar_url, prompt_template, tts_language, custom_lists, all_list_name)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [id, username, avatars[index], text(user.promptTemplate, 5000) || null, text(user.ttsLanguage, 20) || null,
          listNames(user.customLists), text(user.allListName, 60) || 'All'],
      );
    }
    const primary = users.find((user) => user.isPrimary === true);
    if (primary) await makePrimary(db, (text(primary.id, 100) || text(primary.username, 100)).toLowerCase());

    const prompt = text(body.config?.promptTemplate ?? body.promptTemplate, 5000);
    const language = text(body.config?.ttsLanguage ?? body.ttsLanguage, 20);
    if (prompt) await saveSetting(db, 'prompt_template', prompt);
    if (language) await saveSetting(db, 'tts_language', language);

    if (replace) await db.query('delete from words');
    const everyone = await rows<User>(db, 'select * from users order by is_primary desc, id');
    if (!everyone.length) throw new Problem(400, 'Create a user first.');
    const perUser = Map.groupBy(items, ({ userId }) => everyone.find((user) => user.id === userId)?.id ?? (userId ? '' : everyone[0].id));
    if (perUser.has('')) throw new Problem(400, `The backup has words of "${perUser.get('')![0].userId}", but not the user itself.`);
    for (const [userId, theirs] of perUser) {
      added += await insertAll(db, userId, theirs.map(({ item }) => item), replace ? 'replace' : 'merge');
    }
    await db.query('update users set version = greatest(version + 1, $1)', [Date.now()]);
  });

  const words = `Restored ${added} ${added === 1 ? 'word' : 'words'}.`;
  return created ? `${words} Set a password for the ${created === 1 ? 'new user' : `${created} new users`}.` : words;
}

export async function makePrimary(db: Db, id: string) {
  await db.query('update users set is_primary = false where is_primary and id <> $1', [id]);
  await db.query('update users set is_primary = true where id = $1', [id]);
}
