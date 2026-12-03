/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as jsdom from 'jsdom';
import * as iframeWorker from '../../js/iframe-worker';
import * as pageType from '../../js/page_type';
import * as ports from '../../js/ports';
import * as transaction from '../../js/transaction';

describe('iframe-worker fetchURL and sign-in fast-fail', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  let listeners: ((msg: unknown) => void)[] = [];
  let postedMessages: unknown[] = [];

  function setDom(url: string, inIframe: boolean, windowName: string): void {
    const dom = new jsdom.JSDOM('<!doctype html><html><body></body></html>', {
      url,
    });
    const selfObj = {};
    const topObj = inIframe ? {} : selfObj;
    Object.defineProperty(globalThis, 'window', {
      value: {
        self: selfObj,
        top: topObj,
        name: windowName,
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: dom.window.document,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    listeners = [];
    postedMessages = [];

    jest.spyOn(ports, 'getBackgroundPort').mockResolvedValue({
      postMessage: (msg: unknown) => {
        postedMessages.push(msg);
      },
    } as unknown as chrome.runtime.Port);

    jest.spyOn(ports, 'addMessageListener').mockImplementation((l) => {
      listeners.push(l);
    });

    jest.spyOn(ports, 'removeMessageListener').mockImplementation((l) => {
      const idx = listeners.indexOf(l);
      if (idx !== -1) {
        listeners.splice(idx, 1);
      }
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();

    const restore = (name: string, orig: unknown) => {
      if (orig === undefined) {
        delete (globalThis as Record<string, unknown>)[name];
      } else {
        Object.defineProperty(globalThis, name, {
          value: orig,
          configurable: true,
          writable: true,
        });
      }
    };

    restore('window', origWindow);
    restore('document', origDocument);
  });

  test('fetchURL resolves on matching response and removes its listener', async () => {
    setDom('https://www.amazon.com/your-orders/orders', false, '');

    const promise = iframeWorker.fetchURL(
      'https://www.amazon.com/page1',
      '//div',
      'test',
      5000,
    );

    await Promise.resolve();
    expect(listeners.length).toBe(1);
    const req = postedMessages[0] as { guid: string };

    listeners[0]({
      action: 'fetch_url_response',
      guid: req.guid,
      status: 'OK',
      html: '<html>ok</html>',
      url: 'https://www.amazon.com/page1',
    });

    await expect(promise).resolves.toEqual({
      url: 'https://www.amazon.com/page1',
      html: '<html>ok</html>',
    });
    expect(listeners.length).toBe(0);
  });

  test('fetchURL times out, cleans up listener, and rejects with Timed out', async () => {
    jest.useFakeTimers();
    setDom('https://www.amazon.com/your-orders/orders', false, '');

    const promise = iframeWorker.fetchURL(
      'https://www.amazon.com/hung',
      '//div',
      'test',
      1000,
    );

    await Promise.resolve();
    expect(listeners.length).toBe(1);

    jest.advanceTimersByTime(1000);

    await expect(promise).rejects.toMatch(/^Timed out/);
    expect(listeners.length).toBe(0);
  });

  test('handleInstructionsResponse fails fast when fetch_url lands on sign-in', async () => {
    const guid = 'signin-guid-1';
    setDom(
      'https://www.amazon.com/ap/signin?openid.pape=1',
      true,
      pageType.makeWorkerName(guid),
    );

    await iframeWorker.handleInstructionsResponse({
      action: 'fetch_url',
      url: 'https://www.amazon.com/your-orders/orders',
      xpath: '//div',
      guid,
    });

    const responseMsg = postedMessages.find(
      (m) => (m as { msg?: { action?: string } }).msg?.action === 'fetch_url_response'
    ) as { msg: { guid: string; status: string } } | undefined;

    expect(responseMsg).toBeDefined();
    expect(responseMsg!.msg.guid).toBe(guid);
    expect(responseMsg!.msg.status).toContain('sign-in');

    const removeMsg = postedMessages.find(
      (m) => (m as { msg?: { action?: string } }).msg?.action === 'remove_iframe_worker'
    );
    expect(removeMsg).toBeDefined();
  });

  test('handleInstructionsResponse reports scrape_complete and removes iframe on sign-in for transactions', async () => {
    const guid = 'tx-signin-guid';
    setDom(
      'https://www.amazon.com/ap/signin?openid.pape=1',
      true,
      pageType.makeWorkerName(guid),
    );

    await iframeWorker.handleInstructionsResponse({
      action: 'scrape_transactions',
      years: ['2025'],
      scrape_id: 'scrape-99',
    });

    const completeMsg = postedMessages.find(
      (m) => (m as { action?: string }).action === 'scrape_complete'
    ) as { scrape_id?: string } | undefined;
    expect(completeMsg?.scrape_id).toBe('scrape-99');

    const removeMsg = postedMessages.find(
      (m) => (m as { msg?: { action?: string } }).msg?.action === 'remove_iframe_worker'
    );
    expect(removeMsg).toBeDefined();
  });

  test('handleInstructionsResponse delegates scrape_complete when transactions are published', async () => {
    const guid = 'tx-ok-guid';
    setDom(
      'https://www.amazon.com/cpe/yourpayments/transactions',
      true,
      pageType.makeWorkerName(guid),
    );

    const publishSpy = jest
      .spyOn(transaction, 'reallyScrapeAndPublish')
      .mockResolvedValue(true);

    await iframeWorker.handleInstructionsResponse({
      action: 'scrape_transactions',
      years: ['2025'],
      client: 'Azad UI',
      scrape_id: 'scrape-100',
    });

    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy.mock.calls[0][4]).toBe('scrape-100');

    const completeMsg = postedMessages.find(
      (m) => (m as { action?: string }).action === 'scrape_complete'
    );
    expect(completeMsg).toBeUndefined();

    const removeMsg = postedMessages.find(
      (m) => (m as { msg?: { action?: string } }).msg?.action === 'remove_iframe_worker'
    );
    expect(removeMsg).toBeDefined();
  });

  test('handleInstructionsResponse reports scrape_complete when publishing transactions fails', async () => {
    const guid = 'tx-fail-guid';
    setDom(
      'https://www.amazon.com/cpe/yourpayments/transactions',
      true,
      pageType.makeWorkerName(guid),
    );

    jest
      .spyOn(transaction, 'reallyScrapeAndPublish')
      .mockResolvedValue(false);

    await iframeWorker.handleInstructionsResponse({
      action: 'scrape_transactions',
      years: ['2025'],
      client: 'Azad UI',
      scrape_id: 'scrape-101',
    });

    const completeMsg = postedMessages.find(
      (m) => (m as { action?: string }).action === 'scrape_complete'
    ) as { scrape_id?: string } | undefined;
    expect(completeMsg?.scrape_id).toBe('scrape-101');
  });
});
