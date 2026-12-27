export type SharedGame = { slug: string; title: string; blurb: string; kind?: string };
export type Share = { title: string; description: string; path: string; image: string };
export const SITE_URL: string;
export function esc(text: unknown): string;
export function shareTags(share: Share): string;
export function gameShare(game: SharedGame, path: string): Share;
export function addShareTags(html: string, game: SharedGame): string;
