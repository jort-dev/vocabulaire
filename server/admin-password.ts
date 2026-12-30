// Sets the admin password: echo 'the password' | DATABASE=... node server/admin-password.ts
import { readFileSync } from 'node:fs';
import { setAdminPassword } from './auth.ts';
import { pool, setUp } from './db.ts';

const password = readFileSync(0, 'utf8').trim();
if (!password) throw new Error('No password given');
await setUp();
await setAdminPassword(password);
await pool.end();
console.log('Admin password changed');
