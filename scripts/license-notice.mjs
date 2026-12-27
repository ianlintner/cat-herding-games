/**
 * Redistribution notice for third-party games.
 *
 * Vite builds (and hand-picked static trees) emit only the files the builder
 * copies, which drops the upstream LICENSE. This helper is the single place
 * that copies the reviewed source repo's notice into dist/<slug>/LICENSE.txt,
 * and it fails closed when the notice is missing or empty. Every cloned source
 * kind must call it; committed artifact kinds never clone a third-party repo
 * and are rejected by assertTrustPolicy instead.
 */
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function shipLicenseNotice(slug, sourceRoot, dest) {
  const license = join(sourceRoot, 'LICENSE');
  if (!existsSync(license) || statSync(license).size === 0) {
    throw new Error(
      `${slug}: third-party source has no LICENSE at ${sourceRoot}; ` +
        `the redistribution notice cannot be shipped.`,
    );
  }
  copyFileSync(license, join(dest, 'LICENSE.txt'));
  console.log(`⚖ ${slug}: shipped upstream LICENSE as dist/${slug}/LICENSE.txt`);
}
