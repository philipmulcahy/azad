/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

export enum ScrapeState {
  STARTING = 'STARTING',
  RUNNING = 'RUNNING',
  RENDERING = 'RENDERING',
  COMPLETED = 'COMPLETED',
  ABORTED = 'ABORTED',
  FAILED = 'FAILED',
}

export type ScrapeKind = 'orders' | 'transactions';

export interface ScrapeProgress {
  phase: string;
  completed?: number;
  total?: number;
}

export interface ScrapeSnapshot {
  id: string;
  label: string;
  kind: ScrapeKind;
  state: ScrapeState;
  progress: ScrapeProgress;
  startedAt: number;
  lastHeartbeatAt: number;
  error?: string;
}

export function isTerminalState(state: ScrapeState): boolean {
  return (
    state === ScrapeState.COMPLETED ||
    state === ScrapeState.ABORTED ||
    state === ScrapeState.FAILED
  );
}

export class Scrape {
  readonly id: string;
  readonly label: string;
  readonly kind: ScrapeKind;
  readonly startedAt: number;

  private _state: ScrapeState = ScrapeState.STARTING;
  private _portKey: string | null = null;
  private _iframeGuids: Set<string> = new Set();
  private _progress: ScrapeProgress;
  private _lastHeartbeatAt: number;
  private _error?: string;
  private _clock: () => number;

  constructor(
    id: string,
    label: string,
    kind: ScrapeKind,
    clock: () => number = () => Date.now(),
    iframeGuid?: string,
  ) {
    this.id = id;
    this.label = label;
    this.kind = kind;
    this._clock = clock;
    const now = this._clock();
    this.startedAt = now;
    this._lastHeartbeatAt = now;
    this._progress = { phase: 'starting' };
    if (iframeGuid !== undefined) {
      this._iframeGuids.add(iframeGuid);
    }
  }

  state(): ScrapeState {
    return this._state;
  }

  isActive(): boolean {
    return !isTerminalState(this._state);
  }

  portKey(): string | null {
    return this._portKey;
  }

  iframeGuids(): string[] {
    return [...this._iframeGuids];
  }

  addIframeGuid(guid: string): void {
    if (this.isActive()) {
      this._iframeGuids.add(guid);
    }
  }

  removeIframeGuid(guid: string): void {
    this._iframeGuids.delete(guid);
  }

  bindPort(portKey: string): boolean {
    if (!this.isActive()) {
      return false;
    }

    this._portKey = portKey;
    return true;
  }

  markRunning(phase?: string): boolean {
    if (this._state !== ScrapeState.STARTING) {
      return false;
    }

    this._state = ScrapeState.RUNNING;
    this._lastHeartbeatAt = this._clock();
    if (phase !== undefined) {
      this._progress = { ...this._progress, phase };
    }
    return true;
  }

  updateProgress(progress: Partial<ScrapeProgress>): boolean {
    if (!this.isActive()) {
      return false;
    }

    if (this._state === ScrapeState.STARTING) {
      this._state = ScrapeState.RUNNING;
    }

    this._lastHeartbeatAt = this._clock();
    this._progress = {
      ...this._progress,
      ...progress,
    };
    return true;
  }

  markRendering(): boolean {
    if (
      this._state !== ScrapeState.STARTING &&
      this._state !== ScrapeState.RUNNING
    ) {
      return false;
    }

    this._state = ScrapeState.RENDERING;
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'rendering table' };
    return true;
  }

  complete(): boolean {
    if (!this.isActive()) {
      return false;
    }

    this._state = ScrapeState.COMPLETED;
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'complete' };
    return true;
  }

  abort(): boolean {
    if (!this.isActive()) {
      return false;
    }

    this._state = ScrapeState.ABORTED;
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'cancelled' };
    return true;
  }

  fail(reason: string): boolean {
    if (!this.isActive()) {
      return false;
    }

    this._state = ScrapeState.FAILED;
    this._error = reason;
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'failed' };
    return true;
  }

  snapshot(): ScrapeSnapshot {
    return {
      id: this.id,
      label: this.label,
      kind: this.kind,
      state: this._state,
      progress: { ...this._progress },
      startedAt: this.startedAt,
      lastHeartbeatAt: this._lastHeartbeatAt,
      ...(this._error !== undefined ? { error: this._error } : {}),
    };
  }
}

export type StartScrapeResult =
  | { ok: true; scrape: Scrape }
  | { ok: false; active: ScrapeSnapshot };

export interface ClearedScrapeResult {
  snapshot: ScrapeSnapshot;
  iframeGuids: string[];
}

export class ScrapeManager {
  private _active: Scrape | null = null;
  private _nextSeq = 0;
  private _idGenerator: () => string;
  private _clock: () => number;

  constructor(
    idGenerator?: () => string,
    clock: () => number = () => Date.now(),
  ) {
    this._idGenerator = idGenerator ?? (() => `scrape-${++this._nextSeq}`);
    this._clock = clock;
  }

  active(): Scrape | null {
    return this._active;
  }

  getActive(id: string): Scrape | null {
    if (this._active !== null && this._active.id === id) {
      return this._active;
    }
    return null;
  }

  tryStart(
    label: string,
    kind: ScrapeKind,
    iframeGuid?: string,
  ): StartScrapeResult {
    if (this._active !== null && this._active.isActive()) {
      return { ok: false, active: this._active.snapshot() };
    }

    const scrape = new Scrape(
      this._idGenerator(),
      label,
      kind,
      this._clock,
      iframeGuid,
    );

    this._active = scrape;
    return { ok: true, scrape };
  }

  complete(id: string): ScrapeSnapshot | null {
    const scrape = this.getActive(id);
    if (!scrape) {
      return null;
    }

    scrape.complete();
    this._active = null;
    return scrape.snapshot();
  }

  fail(id: string, reason: string): ScrapeSnapshot | null {
    const scrape = this.getActive(id);
    if (!scrape) {
      return null;
    }

    scrape.fail(reason);
    this._active = null;
    return scrape.snapshot();
  }

  failForPort(portKey: string, reason: string): ClearedScrapeResult | null {
    if (this._active === null || this._active.portKey() !== portKey) {
      return null;
    }

    const scrape = this._active;
    const iframeGuids = scrape.iframeGuids();
    scrape.fail(reason);
    this._active = null;
    return { snapshot: scrape.snapshot(), iframeGuids };
  }

  abort(): ClearedScrapeResult | null {
    if (this._active === null) {
      return null;
    }

    const scrape = this._active;
    const iframeGuids = scrape.iframeGuids();
    scrape.abort();
    this._active = null;
    return { snapshot: scrape.snapshot(), iframeGuids };
  }
}
