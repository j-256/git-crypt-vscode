import { readFile } from 'node:fs/promises';
import { validateCover } from '../tools/cover/image.mjs';

const cover = await readFile(new URL('../docs/screenshots/cover.png', import.meta.url));
validateCover(cover);
console.log('Documentation cover shows both lock badges');
