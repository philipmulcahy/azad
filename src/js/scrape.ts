/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

export const DEFAULT_STALE_TIMEOUT_MS = 90_000;

export enum ScrapeState {
  STARTING = 'STARTING',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  ABORTED = 'ABORTED',
  FAILED = 'FAILED',
}

/*
               [STARTING]
                 │  │  │
     ╭───────────╯  │  ╰──────────────┬───────────────╮
     │              v                 │               │
     │           RUNNING ◄──╮         │               │
     │            │ │ │  │  │         │               │
     │            │ │ │  ╰──╯         │               │
     │            │ │ │ (progress)    │               │
     │            │ │ │               │               │
     │            │ │ ╰───────────────┼───────────────┤
     │            │ ╰─────────────────┤               │
     v            v                   v               v
     ╰──────►(COMPLETED)          (ABORTED)        (FAILED)
*/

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
  readonly tableType: string;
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
    tableType?: string,
  ) {
    this.id = id;
    this.label = label;
    this.kind = kind;
    this.tableType = tableType ?? kind;
    this._clock = clock;
    const now = this._clock();
    this.startedAt = now;
    this._lastHeartbeatAt = now;
    this._progress = { phase: 'starting' };
    if (iframeGuid !== undefined) {
      this._iframeGuids.add(iframeGuid);
    }
    console.log('Scrape', this._state, this.id, this.label, this.tableType);
  }

  private changeState(newState: ScrapeState, detail?: string): void {
    if (detail) {
      console.log(
        'Scrape', this._state, '->', newState, this.id, this.label, detail
      );
    } else {
      console.log(
        'Scrape', this._state, '->', newState, this.id, this.label
      );
    }
    this._state = newState;
  }

  state(): ScrapeState {
    return this._state;
  }

  lastHeartbeatAt(): number {
    return this._lastHeartbeatAt;
  }

  isActive(): boolean {
    return !isTerminalState(this._state);
  }

  isStale(staleTimeoutMs: number = DEFAULT_STALE_TIMEOUT_MS): boolean {
    if (!this.isActive()) {
      return false;
    }

    return (this._clock() - this._lastHeartbeatAt) >= staleTimeoutMs;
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

    this.changeState(ScrapeState.RUNNING, phase);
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

    const wasStarting = this._state === ScrapeState.STARTING;
    const nextPhase = progress.phase ?? this._progress.phase;
    const nextCompleted =
      progress.completed !== undefined
        ? progress.completed
        : this._progress.completed;
    const nextTotal =
      progress.total !== undefined
        ? progress.total
        : this._progress.total;

    const changed =
      wasStarting ||
      nextPhase !== this._progress.phase ||
      nextCompleted !== this._progress.completed ||
      nextTotal !== this._progress.total;

    if (!changed) {
      return false;
    }

    if (wasStarting) {
      this.changeState(ScrapeState.RUNNING, nextPhase);
    }

    this._lastHeartbeatAt = this._clock();
    this._progress = {
      phase: nextPhase,
      ...(nextCompleted !== undefined ? { completed: nextCompleted } : {}),
      ...(nextTotal !== undefined ? { total: nextTotal } : {}),
    };
    return true;
  }

  complete(): boolean {
    if (!this.isActive()) {
      return false;
    }

    this.changeState(ScrapeState.COMPLETED);
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'complete' };
    return true;
  }

  abort(): boolean {
    if (!this.isActive()) {
      return false;
    }

    this.changeState(ScrapeState.ABORTED);
    this._lastHeartbeatAt = this._clock();
    this._progress = { ...this._progress, phase: 'cancelled' };
    return true;
  }

  fail(reason: string): boolean {
    if (!this.isActive()) {
      return false;
    }

    this.changeState(ScrapeState.FAILED, reason);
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

export interface ClearedScrapeResult {
  snapshot: ScrapeSnapshot;
  iframeGuids: string[];
  ownerPortKey: string | null;
}

export type StartScrapeResult =
  | { ok: true; scrape: Scrape; expired?: ClearedScrapeResult }
  | { ok: false; active: ScrapeSnapshot };

export class ScrapeManager {
  private _active: Scrape | null = null;
  private _nextSeq = 0;
  private _idGenerator: () => string;
  private _clock: () => number;
  private _staleTimeoutMs: number;

  constructor(
    idGenerator?: () => string,
    clock: () => number = () => Date.now(),
    staleTimeoutMs: number = DEFAULT_STALE_TIMEOUT_MS,
  ) {
    this._idGenerator = idGenerator ?? (() => `scrape-${++this._nextSeq}`);
    this._clock = clock;
    this._staleTimeoutMs = staleTimeoutMs;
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

  expireIfStale(): ClearedScrapeResult | null {
    if (
      this._active === null ||
      !this._active.isStale(this._staleTimeoutMs)
    ) {
      return null;
    }

    const scrape = this._active;
    const iframeGuids = scrape.iframeGuids();
    const ownerPortKey = scrape.portKey();
    scrape.fail('timed out waiting for progress');
    this._active = null;
    return { snapshot: scrape.snapshot(), iframeGuids, ownerPortKey };
  }

  tryStart(
    label: string,
    kind: ScrapeKind,
    iframeGuid?: string,
    tableType?: string,
  ): StartScrapeResult {
    const expired = this.expireIfStale();

    if (this._active !== null && this._active.isActive()) {
      return { ok: false, active: this._active.snapshot() };
    }

    const scrape = new Scrape(
      this._idGenerator(),
      label,
      kind,
      this._clock,
      iframeGuid,
      tableType,
    );

    this._active = scrape;
    return expired ? { ok: true, scrape, expired } : { ok: true, scrape };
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
    const ownerPortKey = scrape.portKey();
    scrape.fail(reason);
    this._active = null;
    return { snapshot: scrape.snapshot(), iframeGuids, ownerPortKey };
  }

  abort(): ClearedScrapeResult | null {
    if (this._active === null) {
      return null;
    }

    const scrape = this._active;
    const iframeGuids = scrape.iframeGuids();
    const ownerPortKey = scrape.portKey();
    scrape.abort();
    this._active = null;
    return { snapshot: scrape.snapshot(), iframeGuids, ownerPortKey };
  }
}
