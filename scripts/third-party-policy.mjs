/**
 * The one third-party trust policy for the hub. The builder enforces it before
 * it touches any source (it does not rely on the test gate: standalone builds
 * and `npm run build -- <slug>` have no such gate), and the manifest test
 * imports the same table so the two can never drift apart.
 */

/** Hub-owned repositories need neither an owner allowlist entry nor a pin. */
export const TRUSTED_OWNERS = new Set(['ianlintner']);

/**
 * Reviewed third-party owners. Adding an owner is a trust-boundary change that
 * needs its own review; every game from one of these owners must also pin the
 * reviewed commit in `buildSha`.
 */
export const THIRD_PARTY_OWNERS = new Set(['AI-Data-Slate']);

/** Kinds that ship a committed build artifact and never clone a source repo. */
export const COMMITTED_KINDS = new Set(['nes-rom', 'godot-prebuilt']);

const REPO_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9._-]+)$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const REF_RE = /^[A-Za-z0-9._/-]+$/;
/**
 * Plain git branch names only. Git's own check-ref-format rejects leading
 * dots, `..`, `.lock` segments, `@{`, and `HEAD` as a branch name; reject the
 * same set here before any value reaches a git command. Explicit
 * `refs/heads/x` / `refs/tags/x` are refused too: the manifest uses plain
 * branch names, and `isBranchRef` must not accept tag refs.
 */
function isPlainRef(ref) {
  if (typeof ref !== 'string' || !REF_RE.test(ref)) return false;
  if (ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/')) return false;
  if (ref.includes('//') || ref.includes('..') || ref.includes('@{')) return false;
  if (ref === '@' || ref === 'HEAD' || ref.endsWith('.')) return false;
  return ref.split('/').every((part) =>
    part.length > 0
    && part !== 'HEAD'
    && !part.startsWith('.')
    && !part.endsWith('.lock'),
  );
}

export function repoOwner(repo) {
  const m = typeof repo === 'string' ? REPO_RE.exec(repo) : null;
  return m ? m[1] : null;
}

/** True when the game's source is cloned from a repository this hub does not own. */
export function isThirdParty(game) {
  if (COMMITTED_KINDS.has(game.kind ?? 'vite')) return false;
  const owner = repoOwner(game.repo);
  return owner === null || !TRUSTED_OWNERS.has(owner);
}

/**
 * Enforce the trust policy for one manifest entry before any source operation.
 * Throws with an explicit reason; returns the 40-character pin for third-party
 * games and `undefined` for hub-owned ones.
 */
export function assertTrustPolicy(game) {
  const owner = repoOwner(game.repo);
  if (!owner) {
    throw new Error(`${game.slug}: repo '${game.repo}' is not an owner/name GitHub repository`);
  }
  if (!TRUSTED_OWNERS.has(owner) && !THIRD_PARTY_OWNERS.has(owner)) {
    throw new Error(
      `${game.slug}: repo owner '${owner}' is not a trusted owner. ` +
        `Add it to THIRD_PARTY_OWNERS in scripts/third-party-policy.mjs only through a reviewed change.`,
    );
  }
  // Committed-artifact kinds never clone a third-party source repo, so the
  // LICENSE notice cannot be sourced from one. Fail closed here rather than
  // shipping a third-party bundle with no redistribution notice.
  if (!TRUSTED_OWNERS.has(owner) && COMMITTED_KINDS.has(game.kind ?? 'vite')) {
    throw new Error(
      `${game.slug}: third-party ${game.kind} games are not supported; ` +
        `only cloned (vite/static) sources can ship the upstream LICENSE notice.`,
    );
  }
  if (!isThirdParty(game)) return undefined;
  if (typeof game.buildSha !== 'string' || !SHA_RE.test(game.buildSha)) {
    throw new Error(
      `${game.slug}: third-party repository ${game.repo} must pin the reviewed commit ` +
        `in buildSha (40 lowercase hex characters); refusing to build an unreviewed ref.`,
    );
  }
  if (typeof game.ref !== 'string' || !isBranchRef(game.ref)) {
    throw new Error(`${game.slug}: ref '${game.ref}' is not a plain git branch name`);
  }
  return game.buildSha;
}

/** True only for git branch refs; explicit tag refs are not branch refs. */
export function isBranchRef(ref) {
  return isPlainRef(ref) && !ref.startsWith('refs/');
}

/** Fail closed when a checkout is not the reviewed commit of a pinned game. */
export function assertBuildSha(slug, sha, buildSha) {
  if (buildSha === undefined || buildSha === null) return;
  if (typeof buildSha !== 'string' || !SHA_RE.test(buildSha)) {
    throw new Error(`${slug}: buildSha '${String(buildSha)}' is not a 40-character commit SHA`);
  }
  if (sha !== buildSha) {
    throw new Error(
      `${slug}: source is at ${sha}, expected reviewed pin ${buildSha}. ` +
        `Update buildSha in games.json only after reviewing the upstream change.`,
    );
  }
}
