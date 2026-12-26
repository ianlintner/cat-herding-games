/** Fail closed when a pinned third-party source does not match the reviewed commit. */
export function assertBuildSha(slug, sha, buildSha) {
  if (buildSha && sha !== buildSha) {
    throw new Error(
      `${slug}: source is at ${sha}, expected reviewed pin ${buildSha}. ` +
      `Update buildSha in games.json only after reviewing the upstream change.`,
    );
  }
}
