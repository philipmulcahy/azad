/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import {
  Scrape,
  ScrapeManager,
  ScrapeState,
  isTerminalState,
} from '../../js/scrape';

describe('Scrape state machine', () => {
  test('transitions STARTING -> RUNNING -> COMPLETED and updates heartbeat', () => {
    let now = 1000;
    const scrape = new Scrape('s-1', '2025', 'orders', () => now);

    expect(scrape.state()).toBe(ScrapeState.STARTING);
    expect(scrape.isActive()).toBe(true);
    expect(scrape.snapshot().startedAt).toBe(1000);
    expect(scrape.snapshot().lastHeartbeatAt).toBe(1000);

    now = 1500;
    expect(scrape.markRunning('fetching orders')).toBe(true);
    expect(scrape.state()).toBe(ScrapeState.RUNNING);
    expect(scrape.snapshot().lastHeartbeatAt).toBe(1500);
    expect(scrape.snapshot().progress.phase).toBe('fetching orders');

    now = 2000;
    expect(scrape.updateProgress({ completed: 10, total: 50 })).toBe(true);
    expect(scrape.snapshot().progress).toEqual({
      phase: 'fetching orders',
      completed: 10,
      total: 50,
    });
    expect(scrape.snapshot().lastHeartbeatAt).toBe(2000);

    now = 3000;
    expect(scrape.complete()).toBe(true);
    expect(scrape.state()).toBe(ScrapeState.COMPLETED);
    expect(scrape.isActive()).toBe(false);
    expect(isTerminalState(scrape.state())).toBe(true);

    // Terminal states ignore further transitions.
    expect(scrape.updateProgress({ completed: 99 })).toBe(false);
    expect(scrape.abort()).toBe(false);
    expect(scrape.fail('late error')).toBe(false);
    expect(scrape.state()).toBe(ScrapeState.COMPLETED);
  });

  test('updateProgress from STARTING advances to RUNNING', () => {
    const scrape = new Scrape('s-2', '2025', 'transactions');
    expect(scrape.updateProgress({ phase: 'page 1', completed: 20 })).toBe(true);
    expect(scrape.state()).toBe(ScrapeState.RUNNING);
  });

  test('tracks iframe guids only while active', () => {
    const scrape = new Scrape('s-3', '2025', 'transactions', () => 0, 'guid-1');
    scrape.addIframeGuid('guid-2');
    expect(scrape.iframeGuids()).toEqual(['guid-1', 'guid-2']);

    scrape.removeIframeGuid('guid-1');
    expect(scrape.iframeGuids()).toEqual(['guid-2']);

    scrape.abort();
    scrape.addIframeGuid('guid-3');
    expect(scrape.iframeGuids()).toEqual(['guid-2']);
  });
});

describe('ScrapeManager', () => {
  test('allows only one active scrape at a time', () => {
    const manager = new ScrapeManager();

    const first = manager.tryStart('2025', 'orders');
    expect(first.ok).toBe(true);
    if (!('scrape' in first)) {
      return;
    }

    const second = manager.tryStart('2026', 'transactions');
    expect(second.ok).toBe(false);
    if (!('active' in second)) {
      return;
    }
    expect(second.active.id).toBe(first.scrape.id);
    expect(second.active.label).toBe('2025');
    expect(second.active.state).toBe(ScrapeState.STARTING);
  });

  test('complete only clears when scrape id matches', () => {
    const manager = new ScrapeManager();
    const first = manager.tryStart('2025', 'orders');
    if (!('scrape' in first)) {
      return;
    }

    expect(manager.complete('wrong-id')).toBeNull();
    expect(manager.active()?.id).toBe(first.scrape.id);

    const done = manager.complete(first.scrape.id);
    expect(done?.state).toBe(ScrapeState.COMPLETED);
    expect(manager.active()).toBeNull();

    // Late completion after a new scrape starts does not affect the new scrape.
    const second = manager.tryStart('2026', 'orders');
    expect(second.ok).toBe(true);
    expect(manager.complete(first.scrape.id)).toBeNull();
    expect(manager.active()?.label).toBe('2026');
  });

  test('abort unconditionally clears active scrape and returns tracked iframe guids', () => {
    const manager = new ScrapeManager();
    expect(manager.abort()).toBeNull();

    const first = manager.tryStart('2025', 'transactions', 'tx-guid');
    if (!('scrape' in first)) {
      return;
    }
    first.scrape.addIframeGuid('extra-guid');

    const cleared = manager.abort();
    expect(cleared).not.toBeNull();
    expect(cleared?.snapshot.state).toBe(ScrapeState.ABORTED);
    expect(cleared?.iframeGuids).toEqual(['tx-guid', 'extra-guid']);
    expect(manager.active()).toBeNull();

    expect(manager.tryStart('2026', 'orders').ok).toBe(true);
  });

  test('failForPort clears only when owning port disconnects', () => {
    const manager = new ScrapeManager();
    const first = manager.tryStart('2025', 'orders');
    if (!('scrape' in first)) {
      return;
    }
    first.scrape.bindPort('port-A');

    expect(manager.failForPort('port-B', 'disconnected')).toBeNull();
    expect(manager.active()?.id).toBe(first.scrape.id);

    const failed = manager.failForPort('port-A', 'tab disconnected');
    expect(failed?.snapshot.state).toBe(ScrapeState.FAILED);
    expect(failed?.snapshot.error).toBe('tab disconnected');
    expect(manager.active()).toBeNull();
  });

  test('updateProgress only advances heartbeat when progress changes', () => {
    let now = 1000;
    const scrape = new Scrape('s-hb', '2025', 'orders', () => now);
    scrape.markRunning('fetching orders');
    expect(scrape.lastHeartbeatAt()).toBe(1000);

    now = 3000;
    expect(scrape.updateProgress({ completed: 5, total: 20 })).toBe(true);
    expect(scrape.lastHeartbeatAt()).toBe(3000);

    // Repeating the same counts does not refresh the heartbeat.
    now = 5000;
    expect(scrape.updateProgress({ completed: 5, total: 20 })).toBe(false);
    expect(scrape.lastHeartbeatAt()).toBe(3000);

    // Advancing counts refreshes the heartbeat.
    now = 7000;
    expect(scrape.updateProgress({ completed: 6, total: 20 })).toBe(true);
    expect(scrape.lastHeartbeatAt()).toBe(7000);
  });

  test('expireIfStale fails stale RUNNING scrape', () => {
    let now = 0;
    const manager = new ScrapeManager(undefined, () => now, 10_000);

    const started = manager.tryStart('2025', 'transactions', 'tx-1');
    if (!('scrape' in started)) {
      return;
    }
    started.scrape.bindPort('port-A');
    started.scrape.markRunning('scraping transactions');

    now = 9_999;
    expect(manager.expireIfStale()).toBeNull();

    now = 10_000;
    const expired = manager.expireIfStale();
    expect(expired).not.toBeNull();
    expect(expired?.snapshot.state).toBe(ScrapeState.FAILED);
    expect(expired?.snapshot.error).toBe('timed out waiting for progress');
    expect(expired?.iframeGuids).toEqual(['tx-1']);
    expect(expired?.ownerPortKey).toBe('port-A');
    expect(manager.active()).toBeNull();
  });

  test('tryStart lazily expires a stale scrape and starts the new one', () => {
    let now = 1_000;
    const manager = new ScrapeManager(undefined, () => now, 10_000);

    const first = manager.tryStart('2025', 'orders', 'iframe-1');
    if (!('scrape' in first)) {
      return;
    }
    first.scrape.bindPort('port-A');

    now = 11_000;
    const second = manager.tryStart('2026', 'orders');
    expect(second.ok).toBe(true);
    if (!('scrape' in second)) {
      return;
    }
    expect(second.scrape.label).toBe('2026');
    expect(second.expired?.snapshot.id).toBe(first.scrape.id);
    expect(second.expired?.snapshot.state).toBe(ScrapeState.FAILED);
    expect(second.expired?.iframeGuids).toEqual(['iframe-1']);
    expect(second.expired?.ownerPortKey).toBe('port-A');
  });
});
