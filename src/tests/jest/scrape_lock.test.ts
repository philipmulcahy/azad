/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import { ScrapeLock } from '../../js/scrape_lock';

describe('ScrapeLock', () => {
  test('acquires when idle and refuses concurrent acquire', () => {
    const lock = new ScrapeLock();

    const first = lock.tryAcquire('2025', 'orders');
    expect(first.ok).toBe(true);
    if (!('scrape' in first)) {
      return;
    }
    expect(first.scrape.label).toBe('2025');
    expect(first.scrape.kind).toBe('orders');
    expect(first.scrape.portKey).toBeNull();

    const second = lock.tryAcquire('2026', 'orders');
    expect(second.ok).toBe(false);
    if (!('active' in second)) {
      return;
    }
    expect(second.active.id).toBe(first.scrape.id);
    expect(second.active.label).toBe('2025');
  });

  test('release only clears when scrape id matches', () => {
    const lock = new ScrapeLock();

    const first = lock.tryAcquire('2025', 'orders');
    expect(first.ok).toBe(true);
    if (!('scrape' in first)) {
      return;
    }

    expect(lock.release('wrong-id')).toBe(false);
    expect(lock.current()?.id).toBe(first.scrape.id);

    expect(lock.release(first.scrape.id)).toBe(true);
    expect(lock.current()).toBeNull();

    // Late duplicate release does nothing once a new scrape owns the lock.
    const second = lock.tryAcquire('2026', 'orders');
    expect(second.ok).toBe(true);
    expect(lock.release(first.scrape.id)).toBe(false);
    expect(lock.current()?.label).toBe('2026');
  });

  test('forceClear unconditionally deletes lock and returns previous scrape', () => {
    const lock = new ScrapeLock();

    expect(lock.forceClear()).toBeNull();

    const first = lock.tryAcquire('2025', 'transactions', 'iframe-guid-1');
    expect(first.ok).toBe(true);

    const cleared = lock.forceClear();
    expect(cleared).not.toBeNull();
    expect(cleared?.iframeGuid).toBe('iframe-guid-1');
    expect(lock.current()).toBeNull();

    const second = lock.tryAcquire('2026', 'orders');
    expect(second.ok).toBe(true);
  });

  test('releaseForPort clears only when owning port disconnects', () => {
    const lock = new ScrapeLock();

    const first = lock.tryAcquire('2025', 'orders');
    expect(first.ok).toBe(true);
    if (!('scrape' in first)) {
      return;
    }

    expect(lock.bindPort('wrong-id', 'port-A')).toBe(false);
    expect(lock.bindPort(first.scrape.id, 'port-A')).toBe(true);

    expect(lock.releaseForPort('port-B')).toBeNull();
    expect(lock.current()?.id).toBe(first.scrape.id);

    const released = lock.releaseForPort('port-A');
    expect(released?.id).toBe(first.scrape.id);
    expect(lock.current()).toBeNull();
  });
});
