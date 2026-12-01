/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as orderHeader from '../../js/order_header';
import * as orderListPage from '../../js/order_list_page';

function fakeHeader(id: string): orderHeader.IOrderHeader {
  return {
    id,
    date: new Date('2025-06-01T00:00:00Z'),
    site: 'www.amazon.com',
    list_url: 'https://www.amazon.com/your-orders/orders',
    detail_url: `https://www.amazon.com/dp/${id}`,
    payments_url: '',
    total: '$10.00',
    who: 'Alice',
  } as unknown as orderHeader.IOrderHeader;
}

describe('order_list_page.fetchAllPages', () => {
  test('retries a transiently failed page and collects all headers', async () => {
    const attempts = new Map<number, number>();

    const result = await orderListPage.fetchAllPages(
      async (index) => {
        const n = (attempts.get(index) ?? 0) + 1;
        attempts.set(index, n);

        if (index === 10 && n === 1) {
          throw new Error('transient network error');
        }
        if (index < 30) {
          return { headers: [fakeHeader(`ord-${index}`)] };
        }
        return { headers: [] };
      },
      { batchSize: 4, pageSize: 10, retryDelayMillis: 0 },
    );

    expect(result.headers.map(h => h.id)).toEqual(['ord-0', 'ord-10', 'ord-20']);
    expect(result.failedPageIndices).toEqual([]);
    expect(result.truncatedAt).toBeNull();
    expect(attempts.get(10)).toBe(2);
  });

  test('continues past a persistently empty mid-batch page and records it as failed', async () => {
    const result = await orderListPage.fetchAllPages(
      async (index) => {
        if (index === 10) {
          return { headers: [] };
        }
        if (index === 0 || index === 20) {
          return { headers: [fakeHeader(`ord-${index}`)] };
        }
        return { headers: [] };
      },
      { batchSize: 4, pageSize: 10, retryDelayMillis: 0 },
    );

    expect(result.headers.map(h => h.id)).toEqual(['ord-0', 'ord-20']);
    expect(result.failedPageIndices).toEqual([10]);
    expect(result.truncatedAt).toBeNull();
  });

  test('stops and records truncatedAt when an entire batch fails', async () => {
    const result = await orderListPage.fetchAllPages(
      async (index) => {
        if (index < 40) {
          return { headers: [fakeHeader(`ord-${index}`)] };
        }
        throw new Error('server down');
      },
      { batchSize: 4, pageSize: 10, retryDelayMillis: 0 },
    );

    expect(result.headers.map(h => h.id)).toEqual([
      'ord-0', 'ord-10', 'ord-20', 'ord-30',
    ]);
    expect(result.failedPageIndices).toEqual([40, 50, 60, 70]);
    expect(result.truncatedAt).toBe(40);
  });

  test('exits immediately without retrying when isLive becomes false', async () => {
    let live = true;
    let calls = 0;

    const result = await orderListPage.fetchAllPages(
      async () => {
        calls += 1;
        live = false;
        throw new Error('aborted');
      },
      { batchSize: 2, pageSize: 10, retryDelayMillis: 5000, isLive: () => live },
    );

    expect(calls).toBe(1);
    expect(result.headers).toEqual([]);
    expect(result.truncatedAt).toBeNull();
  });
});
