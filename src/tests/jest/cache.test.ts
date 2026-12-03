/* Copyright(c) 2018-2020 Philip Mulcahy. */
/* jshint strict: true, esversion: 6 */

'use strict';

import * as cachestuff from '../../js/cachestuff';

describe('cache operations', () => {

  test('end to end', async () => {
    const cache = cachestuff.createLocalCache('TESTENDTOEND');
    cache.clear();
    cache.set('test_key', 'the quick brown fox');
    const retrieved = await cache.get('test_key');
    expect(retrieved).toEqual('the quick brown fox');
  });

  test('fill', () => {
    const cache = cachestuff.createLocalCache('TESTFILL');
    cache.clear();
    Array.from(Array(10000).keys()).forEach( i => {
        cache.set('test_key' + i, 'the quick brown fox');
    });
    cache.clear();
  });

  test('deep serialisation', async () => {
    const cache = cachestuff.createLocalCache('TESTDEEPSERIALIZATION');
    cache.clear();
    cache.set('X', {
        'a': {
            'b': {
                'c': {
                    'd': {
                        'e': true
                    },
                },
            },
        },
    });
    const retrieved = await cache.get('X') as { a: { b: { c: { d: { e: boolean } } } } };
    expect(retrieved.a.b.c.d.e).toEqual(true);
  });

  test('restore parent', async () => {
    interface MockOrder {
      a: string;
      items: { parent_order: Promise<MockOrder> | null }[];
      child_thing: { parent_order: Promise<MockOrder> | null };
    }

    const order: MockOrder = {
      a: 'A',
      items: [{parent_order: null}],
      child_thing: {parent_order: null}
    };
    const parent = Promise.resolve(order);
    order.items[0].parent_order = parent;
    order.child_thing.parent_order = parent;

    const cache = cachestuff.createLocalCache('TESTRESTOREPARENT');
    cache.clear();
    cache.set('my_order', order);

    const retrieved = await cache.get('my_order') as MockOrder;
    const item_parent = await retrieved.items[0].parent_order;
    const other_child_parent = await retrieved.child_thing.parent_order;

    expect(item_parent!.a).toEqual('A');
    expect(other_child_parent!.a).toEqual('A');
  });

  test('clearAllCachesInBackground clears only AZAD_ keys', async () => {
    const backing = new Map<string, unknown>([
      ['AZAD_REQUESTSCHEDULER_k1', 'v1'],
      ['AZAD_TRANSACTIONS_k2', 'v2'],
      ['AZAD_PERIODS_k3', 'v3'],
      ['Azad_StrategyStats_global', 'keep-stats'],
      ['azad_table_type', 'orders'],
    ]);

    const mockStore = {
      get: async (k: string) => backing.get(k) ?? null,
      keys: async () => [...backing.keys()],
      set: async (k: string, v: unknown) => { backing.set(k, v); },
      remove: async (k: string) => { backing.delete(k); },
    };

    const removed = await cachestuff.clearAllCachesInBackground(mockStore);
    expect(removed).toBe(3);
    expect([...backing.keys()].sort()).toEqual([
      'Azad_StrategyStats_global',
      'azad_table_type',
    ]);
  });

  test('registerCacheListenerInBackgroundPage replies with ok/error and returns false for unknown actions', async () => {
    type Listener = (
      request: { action: string; key?: string; value?: unknown },
      sender: unknown,
      responseCallback: (resp: unknown) => void,
    ) => boolean;

    let capturedListener: Listener | null = null;
    const origChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: Listener) => {
            capturedListener = fn;
          },
        },
      },
    };

    try {
      const mockStore = {
        get: async (k: string) => (k === 'good' ? 'val' : Promise.reject(new Error('boom'))),
        keys: async () => ['good'],
        set: async () => Promise.reject(new Error('QUOTA_BYTES quota exceeded')),
        remove: async () => {},
      };

      cachestuff.registerCacheListenerInBackgroundPage(mockStore);
      expect(capturedListener).not.toBeNull();

      // Unrecognized action must return false so the message channel is not held open.
      const unknownCb = jest.fn();
      expect(
        capturedListener!({ action: 'open_tab' }, {}, unknownCb)
      ).toBe(false);
      expect(unknownCb).not.toHaveBeenCalled();

      // Successful get returns { ok: true, value }.
      const okResp = await new Promise<unknown>((resolve) => {
        const keepOpen = capturedListener!(
          { action: 'azad-cache-get', key: 'good' },
          {},
          resolve,
        );
        expect(keepOpen).toBe(true);
      });
      expect(okResp).toEqual({ ok: true, value: 'val' });

      // Failed set returns { ok: false, error } instead of silently dropping responseCallback.
      const errResp = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        const keepOpen = capturedListener!(
          { action: 'azad-cache-set', key: 'k', value: 'v' },
          {},
          (r) => resolve(r as { ok: boolean; error?: string }),
        );
        expect(keepOpen).toBe(true);
      });
      expect(errResp.ok).toBe(false);
      expect(errResp.error).toContain('QUOTA_BYTES');
    } finally {
      if (origChrome === undefined) {
        delete (globalThis as { chrome?: unknown }).chrome;
      } else {
        (globalThis as { chrome?: unknown }).chrome = origChrome;
      }
    }
  });

});
