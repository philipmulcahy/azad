/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

export type ScrapeKind = 'orders' | 'transactions';

export interface ActiveScrape {
  id: string;
  portKey: string | null;
  label: string;
  kind: ScrapeKind;
  iframeGuid?: string;
}

export type AcquireResult =
  | { ok: true; scrape: ActiveScrape }
  | { ok: false; active: ActiveScrape };

export class ScrapeLock {
  private _active: ActiveScrape | null = null;
  private _nextSeq = 0;
  private _idGenerator: () => string;

  constructor(idGenerator?: () => string) {
    this._idGenerator = idGenerator ?? (() => `scrape-${++this._nextSeq}`);
  }

  current(): ActiveScrape | null {
    return this._active;
  }

  tryAcquire(
    label: string,
    kind: ScrapeKind,
    iframeGuid?: string,
  ): AcquireResult {
    if (this._active !== null) {
      return { ok: false, active: this._active };
    }

    const scrape: ActiveScrape = {
      id: this._idGenerator(),
      portKey: null,
      label,
      kind,
      ...(iframeGuid !== undefined ? { iframeGuid } : {}),
    };

    this._active = scrape;
    return { ok: true, scrape };
  }

  bindPort(id: string, portKey: string): boolean {
    if (this._active === null || this._active.id !== id) {
      return false;
    }

    this._active.portKey = portKey;
    return true;
  }

  release(id: string): boolean {
    if (this._active === null || this._active.id !== id) {
      return false;
    }

    this._active = null;
    return true;
  }

  releaseForPort(portKey: string): ActiveScrape | null {
    if (this._active === null || this._active.portKey !== portKey) {
      return null;
    }

    const previous = this._active;
    this._active = null;
    return previous;
  }

  forceClear(): ActiveScrape | null {
    const previous = this._active;
    this._active = null;
    return previous;
  }
}
