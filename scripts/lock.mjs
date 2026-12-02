import {
  openSync,
  readFileSync,
  writeFileSync,
  closeSync,
  unlinkSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export function lockDirectory(directory) {
  const path = resolve(directory, 'instance.lock');
  const owner = JSON.stringify({ pid: process.pid, token: randomUUID() });
  let handle;
  try {
    handle = openSync(path, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = JSON.parse(readFileSync(path, 'utf8'));
    if (!Number.isInteger(previous.pid) || previous.pid < 1)
      throw new Error(
        'Invalid instance lock. Inspect the data directory before restarting.',
      );
    try {
      process.kill(previous.pid, 0);
    } catch (probe) {
      if (probe.code !== 'ESRCH') throw probe;
      unlinkSync(path);
      handle = openSync(path, 'wx', 0o600);
    }
    if (handle === undefined)
      throw new Error(
        'This data directory already has a running instance. Choose a separate directory.',
      );
  }
  writeFileSync(handle, owner);
  closeSync(handle);
  const release = () => {
    try {
      if (readFileSync(path, 'utf8') === owner) unlinkSync(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  };
  process.once('exit', release);
  return () => {
    process.removeListener('exit', release);
    release();
  };
}
