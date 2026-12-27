/**
 * Redistribution notice for third-party games.
 *
 * Vite builds (and hand-picked static trees) emit only the files the builder
 * copies, which drops the upstream LICENSE. This helper is the single place
 * that copies the reviewed source repo's notice into dist/<slug>/LICENSE.txt,
 * and it fails closed when the notice is missing or empty. Every cloned source
 * kind must call it; committed artifact kinds never clone a third-party repo
 * and are rejected by assertTrustPolicy instead.
 *
 * Both ends are symlink-hostile on purpose. A LICENSE symlink in the source
 * checkout could publish a readable file from outside the reviewed tree, and
 * a LICENSE.txt symlink already present in the staged bundle could redirect
 * the copy over an unrelated file. The source must be a real, nonempty file
 * and the destination is written with the O_NOFOLLOW flag (or removed first
 * when that flag is unavailable).
 */
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { constants } from 'node:fs';
import { join } from 'node:path';

export function shipLicenseNotice(slug, sourceRoot, dest) {
  const license = join(sourceRoot, 'LICENSE');
  let info = null;
  try {
    info = lstatSync(license);
  } catch {
    // Missing or unreadable: handle below with the same fail-closed message.
  }
  if (!info?.isFile() || info.size === 0) {
    throw new Error(
      `${slug}: third-party source has no regular, nonempty LICENSE at ${sourceRoot}; ` +
        `the redistribution notice cannot be shipped.`,
    );
  }
  const notice = readFileSync(license);
  if (notice.length === 0) {
    throw new Error(`${slug}: third-party LICENSE at ${sourceRoot} is empty`);
  }
  const out = join(dest, 'LICENSE.txt');
  // Replace any existing entry without following it: a symlink pointing at a
  // file outside the bundle must never become the copy's destination.
  try {
    if (lstatSync(out).isSymbolicLink()) rmSync(out, { force: true });
  } catch {
    // No destination yet (or not accessible): the open below decides.
  }
  let fd;
  try {
    fd = openSync(out, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  } catch (err) {
    throw new Error(`${slug}: refusing to write a notice through ${out}: ${err.message}`);
  }
  try {
    writeFileSync(fd, notice);
  } finally {
    closeSync(fd);
  }
  console.log(`⚖ ${slug}: shipped upstream LICENSE as dist/${slug}/LICENSE.txt`);
}
