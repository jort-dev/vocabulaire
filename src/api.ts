import { read, write } from './storage.ts';

export interface Word {
  id: string;
  word: string;
  translation: string;
  exampleSentences: string[];
  imageUrl: string;
  lists: string[];
  createdAt: number;
  updatedAt: number | null;
}
export type WordFields = Pick<Word, 'word' | 'translation' | 'exampleSentences' | 'imageUrl' | 'lists'>;

export interface User {
  id: string;
  username: string;
  avatarUrl: string | null;
  isPrimary: boolean;
}

export interface Data {
  user: User;
  primaryUser?: string;
  words: Word[];
  lists: string[];
  allListName: string;
  promptTemplate: string;
  defaultPromptTemplate: string;
  ttsLanguage: string;
  version: number;
}

export interface ListChanges {
  lists: string[];
  allListName: string;
  renamed: Record<string, string>;
  removed: string[];
}

export class ApiError extends Error {
  status: number; // 0: no connection
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/* Logging in: a user for as long as the tab is open, the admin until they log out */

const ADMIN = 'vocabulaire_admin';
const userKey = (user: string) => `vocabulaire_token_${user.toLowerCase()}`;

export const adminToken = () => read<string | null>(ADMIN, null);
export const setAdminToken = (token?: string) => write(ADMIN, token);
export const setUserToken = (user: string, token?: string) => write(userKey(user), token, 'sessionStorage');

async function send(method: string, path: string, user?: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  const admin = adminToken();
  if (admin) headers.Authorization = `Bearer ${admin}`;
  const token = user && read<string | null>(userKey(user), null, 'sessionStorage');
  if (token) headers['X-User-Token'] = token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`/api${path}${user ? `?user=${encodeURIComponent(user)}` : ''}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'No connection. Try again.');
  }
  if (response.ok) return response;
  const error = await response.json().catch(() => ({}));
  throw new ApiError(response.status, error.error ?? (response.status === 413 ? 'That is too large.' : 'The server has a problem. Try again later.'));
}

const call = async <T>(method: string, path: string, user?: string, body?: unknown): Promise<T> =>
  (await send(method, path, user, body)).json();

export const getData = (user: string) => call<Data>('GET', '/data', user);
export const getVersion = async (user: string) => (await call<{ version: number }>('GET', '/version', user)).version;
export const getSession = (user: string) => call<{ admin: boolean; user: boolean }>('GET', '/session', user);

export async function logIn(user: string, password: string) {
  setUserToken(user, (await call<{ token: string }>('POST', '/login', user, { password })).token);
}

export async function logOut(user?: string) {
  await call('POST', '/logout', user).catch(() => {});
  if (user) setUserToken(user);
  setAdminToken();
}

export async function changePassword(user: string, newPassword: string, currentPassword: string) {
  setUserToken(user, (await call<{ token: string }>('PUT', '/password', user, { newPassword, currentPassword })).token);
}

// These return all data again, so the page always shows what's in the database
export const addWord = (user: string, word: WordFields) => call<Data>('POST', '/words', user, word);
export const editWord = (user: string, id: string, word: WordFields) => call<Data>('PUT', `/words/${encodeURIComponent(id)}`, user, word);
export const deleteWords = (user: string, ids: string[]) => call<Data>('POST', '/words/delete', user, { ids });
export const orderWords = (user: string, ids: string[]) => call<Data>('POST', '/words/order', user, { ids });
export const changeWordLists = (user: string, change: { ids: string[]; add: string[]; remove: string[] }) =>
  call<Data>('POST', '/words/lists', user, change);
export const createList = (user: string, name: string) => call<Data>('POST', '/lists', user, { name });
export const saveLists = (user: string, changes: ListChanges) => call<Data>('PUT', '/lists', user, changes);
export const saveSettings = (user: string, settings: { promptTemplate?: string; ttsLanguage?: string }) =>
  call<Data>('PUT', '/settings', user, settings);
export const saveAvatar = (user: string, image: string | null) =>
  image ? call<Data>('PUT', '/avatar', user, { image }) : call<Data>('DELETE', '/avatar', user);
export const importWords = (user: string, backup: object, mode: 'merge' | 'replace' | 'undo') =>
  call<Data & { added: number }>('POST', '/import', user, { ...backup, mode });

export const generateImage = async (user: string, prompt: string) =>
  (await call<{ imageUrl: string }>('POST', '/generate-image', user, { prompt })).imageUrl;

export async function download(path: string, user?: string) {
  const response = await send('GET', path, user);
  const name = response.headers.get('Content-Disposition')?.match(/filename="?([^";]+)/)?.[1] ?? 'vocabulaire.json';
  saveFile(await response.blob(), name);
}

export function saveFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/* Admin */

export interface AdminUser extends User {
  wordCount: number;
  hasPassword: boolean;
}
export interface AdminData {
  users: AdminUser[];
  promptTemplate: string;
  builtInPromptTemplate: string;
}

export async function adminLogIn(password: string) {
  setAdminToken((await call<{ token: string }>('POST', '/admin/login', undefined, { password })).token);
}
export async function changeAdminPassword(password: string) {
  setAdminToken((await call<{ token: string }>('PUT', '/admin/password', undefined, { password })).token);
}
export const getAdminData = () => call<AdminData>('GET', '/admin/data');
export const createUser = (username: string, password: string) => call('POST', '/admin/users', undefined, { username, password });
export const editUser = (id: string, username: string, password: string) =>
  call('PUT', `/admin/users/${encodeURIComponent(id)}`, undefined, { username, password });
export const deleteUser = (id: string) => call('DELETE', `/admin/users/${encodeURIComponent(id)}`);
export const makePrimary = (id: string) => call('POST', `/admin/users/${encodeURIComponent(id)}/primary`);
export const saveDefaultPrompt = (promptTemplate: string) => call('PUT', '/admin/prompt', undefined, { promptTemplate });
export const restoreAll = async (backup: object, mode: 'merge' | 'replace') =>
  (await call<{ message: string }>('POST', '/admin/restore', undefined, { ...backup, mode })).message;
