/** Everything in the page that a policy without 'unsafe-inline' refuses to run. */
export function inlineCode(page: string): string[];
/** A script's fingerprint: all of its code. Godot's config counts only if it is more than data. */
export function scriptFingerprint(code: string): string;
/** The page with its checked start script in a file, and that file (name to text). */
export function moveInlineScripts(page: string, known: string | undefined): { page: string; files: Map<string, string> };
