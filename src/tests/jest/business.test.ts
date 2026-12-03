/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as business from '../../js/business';
import * as iframeWorker from '../../js/iframe-worker';
import * as urls from '../../js/url';

describe('business.isBusinessAccount', () => {
  beforeEach(() => {
    business.resetBusinessAccountCacheForTest();
    jest.spyOn(urls, 'getSite').mockReturnValue('www.amazon.com');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    business.resetBusinessAccountCacheForTest();
  });

  test('deduplicates concurrent calls into a single fetchURL probe', async () => {
    let resolveFetch!: (value: iframeWorker.FetchResponse) => void;
    const fetchSpy = jest.spyOn(iframeWorker, 'fetchURL').mockImplementation(
      () => new Promise<iframeWorker.FetchResponse>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const p1 = business.isBusinessAccount();
    const p2 = business.isBusinessAccount();

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch({
      url: 'https://www.amazon.com/gp/css/order-history',
      html: '<html><body><div aria-label="Amazon Business"></div></body></html>',
    });

    await expect(Promise.all([p1, p2])).resolves.toEqual([true, true]);

    // Subsequent calls reuse the cached result without another fetch.
    await expect(business.isBusinessAccount()).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('clears cached promise after a transient failure so callers can retry', async () => {
    const fetchSpy = jest
      .spyOn(iframeWorker, 'fetchURL')
      .mockRejectedValueOnce(new Error('Timed out'))
      .mockResolvedValueOnce({
        url: 'https://www.amazon.com/gp/css/order-history',
        html: '<html><body><div>Personal account</div></body></html>',
      });

    await expect(business.isBusinessAccount()).rejects.toThrow('Timed out');
    await expect(business.isBusinessAccount()).resolves.toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
