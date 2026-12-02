// Erzeugt ein neues Setup-Passwort (oder nimmt das übergebene) und speichert nur den Hash in .env
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generatePassword, hashPassword } from '../src/lib/password.js';

const file = new URL('../.env', import.meta.url);
if (!existsSync(file)) copyFileSync(new URL('../.env.example', import.meta.url), file);
const password = process.argv[2] ?? generatePassword();
const line = `SETUP_PASSWORD_HASH=${hashPassword(password)}`;
const env = readFileSync(file, 'utf8');
writeFileSync(file, /^SETUP_PASSWORD_HASH=.*$/m.test(env)
  ? env.replace(/^SETUP_PASSWORD_HASH=.*$/m, line)
  : `${env.trimEnd()}\n${line}\n`);
console.log(`Setup password: ${password}\nRestart the bot to apply it.`);
