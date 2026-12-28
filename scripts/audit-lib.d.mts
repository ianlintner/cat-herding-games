/** Types for the pure, browser-free audit helpers in audit-lib.mjs. */
export const DEFAULT_BASE: string;
export const VIEWPORTS: Record<string, { width: number; height: number; isMobile: boolean; hasTouch: boolean }>;
export const BYTE_BUDGETS: Record<string, number>;
export const DEFAULT_BYTE_BUDGET: number;
export const START_SELECTORS: Record<string, string>;
export const HUB_START_STEPS: Record<string, string[]>;
export const AFTER_START_KEYS: Record<string, string[]>;
export const CANVAS_CLICK_STEPS: Record<string, { steps: Array<[number, number]>; required: boolean }>;
export const CANVAS_WIDGET_STEPS: Record<string, { api: string; steps: Array<{ testId: string; waitScene: string }> }>;
export type CanvasWidget = { testId: string; label?: string; bounds?: { x: number; y: number; width: number; height: number } };
export function hasWidgetSteps(slug: string): boolean;
export function findWidget(list: CanvasWidget[] | null | undefined, testId: string): CanvasWidget | null;
export function pendingWidgetSteps(steps: Array<{ testId: string; waitScene: string }> | null | undefined, activeScenes: string[] | null | undefined): Array<{ testId: string; waitScene: string }>;
export function widgetCanvasPosition(
  widget: CanvasWidget | null | undefined,
  canvas: { internalWidth: number; internalHeight: number; cssWidth: number; cssHeight: number } | null | undefined,
): { x: number; y: number } | null;
export const PRE_START_DISMISS: Record<string, string>;
export const START_PROOF: Record<string, { hook?: string; scene?: string; phaser?: string; values?: string[]; dom?: boolean }>;
export const QA_SUFFIX: Record<string, string>;
export function readSceneHook(doc: any, headName: string): string[] | null;
export function canvasClickPositions(slug: string, box: { width: number; height: number } | null): Array<{ x: number; y: number }>;
export function canvasClicksRequired(slug: string): boolean;
export function readStartHook(doc: any, hook: string): unknown;
export function startVerdict(slug: string, after: {
  hook?: unknown; hookBefore?: unknown; scenes?: string[] | null; scenesBefore?: string[] | null;
  startControlPresent?: boolean; screenVisible?: boolean;
} | null | undefined): { ok: boolean; why: string; observed?: unknown };
export function startSteps(slug: string, mode: string): string[];
export const SCREEN_SELECTORS: Record<string, string[]>;
export function ownValue<T>(table: Record<string, T>, key: string): T | undefined;
export function parseArgs(argv: string[]): {
  base: string;
  out: string;
  only: string[];
  modes: string[];
  viewports: string[];
};
export function normalizeBase(raw: unknown): string;
export function sumBytes(values: unknown[] | null | undefined): number;
export function safeImageSrc(value: unknown): string;
export function byteBudget(slug: string): number;
export function budgetLine(slug: string, bytes?: number): string;
export function hasSidewaysScroll(metrics: { scrollWidth: number; innerWidth: number }): boolean;
export type ScrollMetrics = { scrollWidth: number; innerWidth: number };
export type ScrollObservation = Record<string, ScrollMetrics | undefined>;
export function screenCoverage(screen: { x?: number; y?: number; width: number; height: number } | null, viewport: { width: number; height: number }, frameBox?: { x: number; y: number; width: number; height: number } | null): number;
export function mergeScroll(before: ScrollObservation | undefined, after: ScrollObservation | undefined, cabinet?: boolean): ScrollObservation;
export function anySidewaysScroll(scroll: ScrollObservation | undefined): boolean;
export function redactUrl(raw: unknown): string;
export function redactDiagnostics(text: unknown): string;
export function redactSecrets(text: unknown): string;
export function containedOutPath(root: string, relativeOut: string): string;
export function safeWrite(directory: string, name: string, content: string | Uint8Array): string;
export function realOrResolve(path: string): string;
export function responseBytes(body: { byteLength: number } | null | undefined, declaredLength: unknown): number;
export function bodylessStatus(status: number): boolean;
export function bodyReadOutcome(status: number, outcome: 'ok' | 'empty' | 'failed'): { bytes: boolean; incomplete: boolean };
export function bodyEvicted(message: string | null | undefined): boolean;
export function isExpectedAbort(args: { reason?: string | null; url?: string | null; frameUrl?: string | null; ignoreUrl?: string | null }): boolean;
export function isTransientNetworkReset(reason: unknown): boolean;
export function isReachable(box: { x: number; y: number; width: number; height: number } | null, viewport: { width: number; height: number }, frameBox?: { x: number; y: number; width: number; height: number } | null): boolean;
export function clickBlockedBy(hit: { inside: boolean; by?: string } | null | undefined): string | null;
export function summarize(cases: Array<Record<string, any>>): { ok: boolean; reasons: string[] };
export function escapeHtml(value: unknown): string;
export function contactSheetHtml(
  rows: Array<{ label: string; before: string; after: string; detail: string }>,
  meta?: Record<string, string>,
): string;
