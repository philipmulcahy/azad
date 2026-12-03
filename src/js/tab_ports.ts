/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

// Helps background.ts pick the root content page port in a specific tab.

/*
 * Builds the map key used by background.ts for content and iframe worker ports.
 */
export function getContentPortKey(port: chrome.runtime.Port): string {
  const name = port?.name;
  const tabId = port?.sender?.tab?.id?.toString() ?? '?';
  const url = port?.sender?.url ?? '?';
  return `${name}#${tabId}#${url}`;
}

/*
 * Returns true if port belongs to the active scrape identified by ownerPortKey.
 * When allowSameTabIframes is true (used for transaction scrapes whose worker
 * runs inside an iframe), any port in the same tab as ownerPortKey matches.
 */
export function isPortOwnedByScrape(
  contentPorts: Record<string, chrome.runtime.Port>,
  port: chrome.runtime.Port,
  ownerPortKey: string | null,
  allowSameTabIframes: boolean = false,
): boolean {
  if (!ownerPortKey) {
    return false;
  }

  if (getContentPortKey(port) === ownerPortKey) {
    return true;
  }

  if (!allowSameTabIframes) {
    return false;
  }

  const ownerTabId = contentPorts[ownerPortKey]?.sender?.tab?.id;
  const portTabId = port?.sender?.tab?.id;
  return ownerTabId !== undefined && portTabId === ownerTabId;
}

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
