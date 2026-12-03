/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as tabPorts from '../../js/tab_ports';

function fakePort(
  name: string,
  tabId?: number,
  url: string = 'https://www.amazon.com/orders',
): chrome.runtime.Port {
  return {
    name,
    sender: tabId === undefined ? {} : { tab: { id: tabId }, url },
  } as unknown as chrome.runtime.Port;
}

describe('tab_ports.rootPortsInTab', () => {
  test('returns only root azad_inject ports for the requested tab in key order', () => {
    const pTab1B = fakePort('azad_inject:200', 1);
    const pTab1A = fakePort('azad_inject:100', 1);
    const pTab1Worker = fakePort('azad_iframe_worker:300', 1);
    const pTab2 = fakePort('azad_inject:050', 2);

    const contentPorts: Record<string, chrome.runtime.Port> = {
      'azad_inject:200#1#https://www.amazon.com/b': pTab1B,
      'azad_inject:100#1#https://www.amazon.com/a': pTab1A,
      'azad_iframe_worker:300#1#https://www.amazon.com/w': pTab1Worker,
      'azad_inject:050#2#https://www.amazon.com/c': pTab2,
    };

    expect(tabPorts.rootPortsInTab(contentPorts, 1)).toEqual([pTab1A, pTab1B]);
    expect(tabPorts.rootPortsInTab(contentPorts, 2)).toEqual([pTab2]);
    expect(tabPorts.rootPortsInTab(contentPorts, 99)).toEqual([]);
  });

  test('returns empty array when tabId is undefined', () => {
    const contentPorts: Record<string, chrome.runtime.Port> = {
      'azad_inject:100#1#https://www.amazon.com/a': fakePort('azad_inject:100', 1),
    };

    expect(tabPorts.rootPortsInTab(contentPorts, undefined)).toEqual([]);
  });
});

describe('tab_ports.getContentPortKey and isPortOwnedByScrape', () => {
  test('builds consistent key with fallbacks for missing sender fields', () => {
    const full = fakePort('azad_inject:abc', 7, 'https://www.amazon.co.uk/a');
    expect(tabPorts.getContentPortKey(full)).toBe(
      'azad_inject:abc#7#https://www.amazon.co.uk/a',
    );

    const bare = fakePort('azad_inject:abc', undefined);
    expect(tabPorts.getContentPortKey(bare)).toBe('azad_inject:abc#?#?');
  });

  test('matches only exact owner port when allowSameTabIframes is false', () => {
    const owner = fakePort('azad_inject:1', 10, 'https://www.amazon.com/a');
    const sameTabWorker = fakePort(
      'azad_iframe_worker:2',
      10,
      'https://www.amazon.com/w',
    );
    const otherTabRoot = fakePort('azad_inject:3', 20, 'https://www.amazon.com/b');
    const ownerKey = tabPorts.getContentPortKey(owner);
    const contentPorts: Record<string, chrome.runtime.Port> = {
      [ownerKey]: owner,
      [tabPorts.getContentPortKey(sameTabWorker)]: sameTabWorker,
      [tabPorts.getContentPortKey(otherTabRoot)]: otherTabRoot,
    };

    expect(tabPorts.isPortOwnedByScrape(contentPorts, owner, ownerKey)).toBe(true);
    expect(
      tabPorts.isPortOwnedByScrape(contentPorts, sameTabWorker, ownerKey),
    ).toBe(false);
    expect(
      tabPorts.isPortOwnedByScrape(contentPorts, otherTabRoot, ownerKey),
    ).toBe(false);
    expect(tabPorts.isPortOwnedByScrape(contentPorts, owner, null)).toBe(false);
  });

  test('matches same-tab iframe workers when allowSameTabIframes is true', () => {
    const owner = fakePort('azad_inject:1', 10, 'https://www.amazon.com/a');
    const sameTabWorker = fakePort(
      'azad_iframe_worker:2',
      10,
      'https://www.amazon.com/w',
    );
    const otherTabWorker = fakePort(
      'azad_iframe_worker:3',
      20,
      'https://www.amazon.com/w',
    );
    const ownerKey = tabPorts.getContentPortKey(owner);
    const contentPorts: Record<string, chrome.runtime.Port> = {
      [ownerKey]: owner,
      [tabPorts.getContentPortKey(sameTabWorker)]: sameTabWorker,
      [tabPorts.getContentPortKey(otherTabWorker)]: otherTabWorker,
    };

    expect(
      tabPorts.isPortOwnedByScrape(contentPorts, owner, ownerKey, true),
    ).toBe(true);
    expect(
      tabPorts.isPortOwnedByScrape(contentPorts, sameTabWorker, ownerKey, true),
    ).toBe(true);
    expect(
      tabPorts.isPortOwnedByScrape(contentPorts, otherTabWorker, ownerKey, true),
    ).toBe(false);
  });
});
