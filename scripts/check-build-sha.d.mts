export {
  assertBuildSha,
  assertTrustPolicy,
  isBranchRef,
  isThirdParty,
  repoOwner,
  THIRD_PARTY_OWNERS,
  TRUSTED_OWNERS,
} from './third-party-policy.mjs';

export type GameLike = { slug: string; repo: string; ref?: string; kind?: string; buildSha?: string };
export function assertBuildSha(slug: string, sha: string, buildSha?: string): void;
export function assertTrustPolicy(game: GameLike): string | undefined;
export function isBranchRef(ref: unknown): boolean;
export function isThirdParty(game: GameLike): boolean;
export function repoOwner(repo: unknown): string | null;
export const TRUSTED_OWNERS: Set<string>;
export const THIRD_PARTY_OWNERS: Set<string>;
