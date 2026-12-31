// Packs the connector as an npm tarball, so `npx <address>` runs it anywhere without publishing it.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { config } from './config.ts';

const read = (f: string) => fs.readFileSync(new URL(`../connector/${f}`, import.meta.url), 'utf8');
const swap = (code: string, name: string, value: string) => {
  const re = new RegExp(`/\\*@${name}\\*/[\\s\\S]*?/\\*@end\\*/`);
  if (!re.test(code)) throw new Error(`connector is missing its ${name} marker`);
  return code.replace(re, () => JSON.stringify(value));
};

function entry(name: string, body: string) {
  const data = Buffer.from(body);
  const h = Buffer.alloc(512);
  const put = (s: string, at: number) => h.write(s, at, 'latin1');
  put(name, 0); put('0000755\0', 100); put('0000000\0', 108); put('0000000\0', 116);
  put(`${data.length.toString(8).padStart(11, '0')}\0`, 124); put('00000000000\0', 136); put('        ', 148);
  put('0', 156); put('ustar\u000000', 257);
  put(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

const code = swap(swap(read('patchbay.mjs'), 'page', read('page.js')), 'server', config.publicUrl);
const version = createHash('sha256').update(code).digest('hex').slice(0, 8);
export const connectorTar = gzipSync(Buffer.concat([
  entry('package/package.json', JSON.stringify({ name: 'patchbay-connector', version: `0.1.0-${version}`, type: 'module', bin: { patchbay: 'patchbay.mjs' }, engines: { node: '>=22' } })),
  entry('package/patchbay.mjs', code), Buffer.alloc(1024),
]));
// The version is in the address because npx caches by address.
export const connectorPath = `/connect-${version}.tgz`;
