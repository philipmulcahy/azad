/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

// Helps background.ts pick the root content page port in a specific tab.

/*
 * Returns the ports of root (non-iframe) content pages in tab tabId, in key
 * order. background.ts keys content ports `${port.name}#${tabId}#${url}`, and
 * a root page's port name starts with 'azad_inject:'.
 */
export function rootPortsInTab(
  contentPorts: Record<string, chrome.runtime.Port>,
  tabId: number | undefined,
): chrome.runtime.Port[] {
  if (tabId === undefined) {
    return [];
  }

  return Object.keys(contentPorts)
    .filter(k => k.startsWith('azad_inject:'))
    .sort()
    .map(k => contentPorts[k])
    .filter(p => p.sender?.tab?.id === tabId);
}
