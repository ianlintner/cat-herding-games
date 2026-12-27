/** Types for the pure, browser-free audit helpers in audit-lib.mjs. */
export const DEFAULT_BASE: string;
export const VIEWPORTS: Record<string, { width: number; height: number; isMobile: boolean; hasTouch: boolean }>;
export const BYTE_BUDGETS: Record<string, number>;
export const DEFAULT_BYTE_BUDGET: number;
export const START_SELECTORS: Record<string, string>;
export const HUB_START_STEPS: Record<string, string[]>;
export const AFTER_START_KEYS: Record<string, string[]>;
export const CANVAS_CLICK_STEPS: Record<string, Array<[number, number]>>;
export const PRE_START_DISMISS: Record<string, string>;
export function canvasClickPositions(slug: string, box: { width: number; height: number } | null): Array<{ x: number; y: number }>;
export function startSteps(slug: string, mode: string): string[];
export const SCREEN_SELECTORS: Record<string, string>;
export function parseArgs(argv: string[]): {
  base: string;
  out: string;
  only: string[];
  modes: string[];
  viewports: string[];
};
export function sumBytes(values: unknown[] | null | undefined): number;
export function safeImageSrc(value: unknown): string;
export function byteBudget(slug: string): number;
export function budgetLine(slug: string, bytes?: number): string;
export function hasSidewaysScroll(metrics: { scrollWidth: number; innerWidth: number }): boolean;
export function screenCoverage(screen: { width: number; height: number } | null, viewport: { width: number; height: number }): number;
export function isReachable(box: { x: number; y: number; width: number; height: number } | null, viewport: { width: number; height: number }, frameBox?: { x: number; y: number; width: number; height: number } | null): boolean;
export function summarize(cases: Array<Record<string, any>>): { ok: boolean; reasons: string[] };
export function escapeHtml(value: unknown): string;
export function contactSheetHtml(
  rows: Array<{ label: string; before: string; after: string; detail: string }>,
  meta?: Record<string, string>,
): string;
