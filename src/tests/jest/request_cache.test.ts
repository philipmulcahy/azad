/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as cachestuff from '../../js/cachestuff';
import * as orderListPage from '../../js/order_list_page';
import * as request from '../../js/request';
import * as requestScheduler from '../../js/request_scheduler';
import * as stats from '../../js/statistics';

function makeScheduler(cache: cachestuff.Cache): requestScheduler.IRequestScheduler {
  const s = new stats.Statistics();
  return {
    schedule: (task) => {
      void task.task();
    },
    abort: () => {},
    get_signin_warned: () => false,
    set_signin_warned: () => {},
    cache: () => cache,
    isLive: () => true,
    purpose: () => 'test',
    stats: () => s,
    overlay_url_map: () => ({}),
  };
}

describe('cachestuff maxAgeMillis', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('returns fresh entry and rejects expired entry', async () => {
    let now = 1_000_000;
    jest.spyOn(Date.prototype, 'getTime').mockImplementation(() => now);

    const cache = cachestuff.createLocalCache('TEST_MAX_AGE');
    cache.clear();
    cache.set('k1', { hello: 'world' });

    await expect(cache.get('k1', 10_000)).resolves.toEqual({ hello: 'world' });
    expect(cache.hitCount()).toBe(1);

    now += 10_001;
    await expect(cache.get('k1', 10_000)).resolves.toBeUndefined();
    expect(cache.hitCount()).toBe(1);
    // Without maxAgeMillis, the entry is still readable.
    await expect(cache.get('k1')).resolves.toEqual({ hello: 'world' });
    expect(cache.hitCount()).toBe(2);
  });
});

describe('request.makeAsyncRequest CachePolicy and nocache', () => {
  test('nocache skips both reading and writing the cache', async () => {
    const getSpy = jest.fn().mockResolvedValue('STALE_CACHED');
    const setSpy = jest.fn().mockResolvedValue(undefined);
    const fakeCache: cachestuff.Cache = {
      get: getSpy,
      set: setSpy,
      clear: async () => {},
      hitCount: () => 0,
    };

    const fetcher: request.IFetcher = {
      execute: async () => ({
        target: { responseText: 'FRESH', responseURL: 'https://www.amazon.com/x' },
      }),
    };

    const result = await request.makeAsyncRequest(
      'https://www.amazon.com/x',
      'test_type',
      fetcher,
      (evt) => evt.target.responseText,
      makeScheduler(fakeCache),
      '1',
      true,
      'test',
    );

    expect(result).toBe('FRESH');
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('shouldCache prevents caching unwanted values and maxAgeMillis is forwarded', async () => {
    const getSpy = jest.fn().mockRejectedValue(new Error('miss'));
    const setSpy = jest.fn().mockResolvedValue(undefined);
    const fakeCache: cachestuff.Cache = {
      get: getSpy,
      set: setSpy,
      clear: async () => {},
      hitCount: () => 0,
    };

    const fetcher: request.IFetcher = {
      execute: async () => ({
        target: { responseText: '', responseURL: 'https://www.amazon.com/empty' },
      }),
    };

    const result = await request.makeAsyncRequest(
      'https://www.amazon.com/empty',
      'test_type',
      fetcher,
      (evt) => evt.target.responseText,
      makeScheduler(fakeCache),
      '1',
      false,
      'test',
      {
        maxAgeMillis: 5_000,
        shouldCache: (v) => v.length > 0,
      },
    );

    expect(result).toBe('');
    expect(getSpy).toHaveBeenCalledWith(expect.any(String), 5_000);
    expect(setSpy).not.toHaveBeenCalled();
  });
});

describe('order_list_page.listPageCachePolicy', () => {
  test('bypasses cache for page 0, current year, and previous year in January', () => {
    const midJan = new Date('2027-01-15T12:00:00Z');
    expect(orderListPage.listPageCachePolicy(2027, 10, midJan).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2026, 10, midJan).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2025, 0, midJan).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2025, 10, midJan)).toEqual({
      nocache: false,
      maxAgeMillis: orderListPage.LIST_PAGE_CACHE_MAX_AGE_MILLIS,
    });
  });

  test('caches previous year starting in February', () => {
    const midFeb = new Date('2027-02-15T12:00:00Z');
    expect(orderListPage.listPageCachePolicy(2027, 10, midFeb).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2026, 10, midFeb)).toEqual({
      nocache: false,
      maxAgeMillis: orderListPage.LIST_PAGE_CACHE_MAX_AGE_MILLIS,
    });
  });
});
