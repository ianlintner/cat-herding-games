/** Everything in the page that a policy without 'unsafe-inline' refuses to run. */
export function inlineCode(html: string): string[];
/** The page without scripts of its own, and the files it loads instead (name to text). */
export function moveInlineScripts(html: string): { page: string; files: Map<string, string> };
