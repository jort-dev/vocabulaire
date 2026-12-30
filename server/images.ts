import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import sharp from 'sharp';
import { pool, rows, type Db } from './db.ts';
import { Problem } from './http.ts';

const PATH = '/api/images/';
const MAX_BYTES = 25_000_000;
sharp.concurrency(2);

// Checks and shrinks a picture and saves it in the database. Returns its address.
export async function saveImage(input: Buffer): Promise<string> {
  let data: Buffer;
  let type: 'gif' | 'png' | 'jpeg';
  try {
    const { format, hasAlpha } = await sharp(input).metadata();
    type = format === 'gif' ? 'gif' : format === 'png' || (hasAlpha && format !== 'jpeg') ? 'png' : 'jpeg';
    if (type === 'gif') {
      data = input; // keeps moving
    } else {
      const image = sharp(input).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true });
      data = await (type === 'png' ? image.png({ compressionLevel: 8 }) : image.jpeg({ quality: 88, mozjpeg: true })).toBuffer();
    }
  } catch {
    throw new Problem(400, "This picture can't be read.");
  }
  const name = `img-${Date.now()}-${randomBytes(6).toString('hex')}.${type === 'jpeg' ? 'jpg' : type}`;
  await pool.query('insert into images (name, mime, data) values ($1, $2, $3)', [name, `image/${type}`, data]);
  return PATH + name;
}

export async function readImage(name: string, db: Db = pool): Promise<{ mime: string; data: Buffer } | undefined> {
  return (await rows<{ mime: string; data: Buffer }>(db, 'select mime, data from images where name = $1', [name]))[0];
}

// A picture can be a saved one, an uploaded one (data:) or one on another website (http)
export async function storeImage(value: unknown): Promise<string | null> {
  if (typeof value !== 'string' || !value.trim()) return null;
  const url = value.trim();
  if (url.startsWith(PATH)) return (await readImage(url.slice(PATH.length))) ? url : null;
  if (url.startsWith('data:image/')) return saveImage(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  if (!/^https?:\/\//i.test(url) || url.length > 2000) return null;
  const downloaded = await download(url).catch(() => null);
  if (!downloaded) return url; // websites can refuse downloads, the browser may still show it
  return saveImage(downloaded).catch(() => url);
}

export async function imageAsDataUrl(url: string | null): Promise<string | null> {
  if (!url?.startsWith(PATH)) return url;
  const image = await readImage(url.slice(PATH.length));
  return image ? `data:${image.mime};base64,${image.data.toString('base64')}` : null;
}

// Pictures that no word or user has anymore. After a day, because of undo and forms that are still open.
export async function removeUnusedImages(): Promise<void> {
  await pool.query(
    `delete from images where created_at < now() - interval '1 day'
      and not exists (select from words where image_url = $1 || name)
      and not exists (select from users where avatar_url = $1 || name)`,
    [PATH],
  );
}

// Visitors choose the address, so never connect to this computer or the home network
const internal = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) internal.addSubnet(address, prefix, 'ipv4');

// Only IPv4: computers at home can have a public IPv6 address
export const isPublic = (address: string) => isIP(address) === 4 && !internal.check(address, 'ipv4');

const publicLookup: LookupFunction = (hostname, options, callback) =>
  lookup(hostname, { ...options, family: 4, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const allowed = addresses.filter(({ address }) => isPublic(address));
    if (!allowed.length) return callback(new Error('Not a public address'), '', 0);
    if (options.all) (callback as (e: null, a: typeof allowed) => void)(null, allowed);
    else callback(null, allowed[0].address, allowed[0].family);
  });

function download(address: string, redirects = 3): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !isPublic(host)) return reject(new Error('Not a public address'));
    const request = (url.protocol === 'https:' ? https : http).get(
      url,
      { lookup: publicLookup, signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*' } },
      (response) => {
        const { statusCode = 0, headers } = response;
        if (statusCode >= 300 && statusCode < 400 && headers.location && redirects > 0) {
          response.destroy();
          return resolve(download(new URL(headers.location, url).href, redirects - 1));
        }
        if (statusCode !== 200) return request.destroy(new Error(`Status ${statusCode}`));
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) request.destroy(new Error('Too large'));
          chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
      },
    );
    request.on('error', reject);
  });
}
