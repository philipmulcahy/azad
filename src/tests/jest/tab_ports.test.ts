/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as tabPorts from '../../js/tab_ports';

function fakePort(name: string, tabId?: number): chrome.runtime.Port {
  return {
    name,
    sender: tabId === undefined ? {} : { tab: { id: tabId } },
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
