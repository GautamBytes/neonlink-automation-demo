import { timingSafeEqual } from 'node:crypto';
import { Problem } from './domain.mjs';

export function secureEqual(left, right) {
  const a = Buffer.from(typeof left === 'string' ? left : '');
  const b = Buffer.from(typeof right === 'string' ? right : '');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
export function sendJson(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(value));
}
export async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16_000) throw new Problem(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Problem(400, 'Send valid JSON.');
  }
}
