/* Copyright(c) 2018-2023 Philip Mulcahy. */

'use strict';

import * as cachestuff from './cachestuff';
import * as crypto from './crypto';
import * as extpay from './extpay_client';
import * as msg from './message_types';
import * as remoteLog from './remote_log';
import { ClearedScrapeResult, ScrapeManager, ScrapeSnapshot } from './scrape';
import * as settings from './settings';
import * as tabPorts from './tab_ports';
import { v4 as uuidv4 } from 'uuid';

export interface FetchUrlMessage {
  action: 'fetch_url';
  guid: string;
  url?: string;
  purpose?: string;
}

export interface GetIframeTaskInstructionsMessage {
  action: 'get_iframe_task_instructions';
  guid: string;
}

export interface RemoteLogMessage {
  action: 'remote_log_with_user_id';
  log_msg: Record<string, string>;
}

export interface RelayToParentMessage {
  action: 'relay_to_parent';
  msg: BackgroundMessage;
}

export interface CheckFeatureAuthorizedMessage {
  action: 'check_feature_authorized';
  feature_id: string;
}

export interface ScrapeMessage {
  action: 'scrape_years' | 'scrape_range' | 'scrape_transactions';
  table_type?: string;
  client?: string;
  guid?: string;
  url?: string;
  purpose?: string;
  years?: number[];
  start_date?: string;
  end_date?: string;
  scrape_id?: string;
}

export interface ScrapeCompleteMessage {
  action: 'scrape_complete';
  scrape_id?: string;
}

export interface StatisticsUpdateMessage {
  action: 'statistics_update';
  periods: number[];
  [key: string]: unknown;
}

export interface FallbackPayloadMessage {
  action:
    | 'start_iframe_worker'
    | 'remove_iframe_worker'
    | 'keepalive'
    | 'transactions'
    | 'show_payment_ui'
    | 'show_extpay_login_ui'
    | 'show_extpay_console'
    | 'clear_cache'
    | 'force_logout'
    | 'abort'
    | 'dump_order_detail';
  [key: string]: unknown;
}

export type BackgroundMessage =
  | FetchUrlMessage
  | GetIframeTaskInstructionsMessage
  | RemoteLogMessage
  | RelayToParentMessage
  | CheckFeatureAuthorizedMessage
  | ScrapeMessage
  | ScrapeCompleteMessage
  | StatisticsUpdateMessage
  | FallbackPayloadMessage;

type IframeTaskMessage = FetchUrlMessage | ScrapeMessage;

const content_ports: Record<string, chrome.runtime.Port> = {};
let control_port: msg.ControlPort | null = null;

class IframeWorkerTaskMap {
  _map: Map<string, IframeTaskMessage>;

  constructor() {
    this._map = new Map<string, IframeTaskMessage>();
  }

  has(guid: string): boolean {
    return this._map.has(guid);
  }

  get(guid: string): IframeTaskMessage | undefined {
    return this._map.get(guid);
  }

  set(guid: string, instructions: IframeTaskMessage) {
    this._map.set(guid, instructions);
  }

  keys(): string[] {
    return [...this._map.keys()];
  }
}

const iframeWorkerTaskSpecs = new IframeWorkerTaskMap();
const scrapes = new ScrapeManager(uuidv4);
const SCRAPE_WATCHDOG_INTERVAL_MS = 10_000;
let scrapeWatchdogTimer: ReturnType<typeof setInterval> | null = null;

function stopScrapeWatchdog(): void {
  if (scrapeWatchdogTimer !== null) {
    clearInterval(scrapeWatchdogTimer);
    scrapeWatchdogTimer = null;
  }
}

function handleExpiredScrape(expired: ClearedScrapeResult): void {
  console.warn(
    `scrape ${expired.snapshot.id} (${expired.snapshot.label}) timed out waiting for progress`
  );
  for (const guid of expired.iframeGuids) {
    broadcastToRootContentPages({
      action: 'remove_iframe_worker',
      guid,
    });
  }
  publishScrapeState(expired.snapshot, expired.ownerPortKey);
}

function ensureScrapeWatchdog(): void {
  if (scrapeWatchdogTimer !== null) {
    return;
  }

  scrapeWatchdogTimer = setInterval(() => {
    if (!scrapes.active()) {
      stopScrapeWatchdog();
      return;
    }

    const expired = scrapes.expireIfStale();
    if (expired) {
      stopScrapeWatchdog();
      handleExpiredScrape(expired);
    }
  }, SCRAPE_WATCHDOG_INTERVAL_MS);
}

function postControlMessage(message: msg.ControlPortMessage): void {
  if (!control_port) {
    return;
  }

  try {
    control_port.postMessage(message);
  } catch (ex) {
    console.debug('cannot post message to control port', ex);
  }
}

function publishScrapeState(
  snapshot: ScrapeSnapshot,
  ownerPortKey?: string | null,
): void {
  const message = {
    action: 'scrape_state' as const,
    scrape: snapshot,
  };

  postControlMessage(message);

  const portKey =
    ownerPortKey !== undefined
      ? ownerPortKey
      : (scrapes.getActive(snapshot.id)?.portKey() ?? null);

  if (portKey && content_ports[portKey]) {
    try {
      content_ports[portKey].postMessage(message);
    } catch (ex) {
      console.debug('cannot post scrape_state to content port', ex);
    }
  }
}

function describeScrape(scrapeMsg: ScrapeMessage): string {
  if (scrapeMsg.years && scrapeMsg.years.length > 0) {
    return scrapeMsg.years.join(', ');
  }

  if (scrapeMsg.start_date && scrapeMsg.end_date) {
    return `${String(scrapeMsg.start_date).slice(0, 10)} -> ${String(scrapeMsg.end_date).slice(0, 10)}`;
  }

  return scrapeMsg.table_type ?? 'scrape';
}

async function getBestContentPortWithKey(): Promise<{
  key: string;
  port: chrome.runtime.Port;
} | null> {
  const [activeTab] = await chrome.tabs.query({
    active: true, lastFocusedWindow: true
  });

  // sorted for consistency
  const keys = Object.keys(content_ports)
    .filter(k => k.startsWith('azad_inject:'))
    .sort((a,b) => {
      if (a>b) { return 1; }
      else if (b>a) { return -1; }
      else { return 0; }
    });

  console.log('getBestContentPort() keys:', keys);

  for (const key of keys) {
    const port = content_ports[key];
    const sender: chrome.runtime.MessageSender = port.sender!;
    const tab: chrome.tabs.Tab = sender.tab!;

    try {
      if (activeTab && tab.id == activeTab.id ) {
        return { key, port };
      }
    } catch (ex) {
      console.warn(ex);
    }
  }

  const fallbackKey = keys.at(0);
  if (fallbackKey) {
    return { key: fallbackKey, port: content_ports[fallbackKey] };
  }

  return null;
}

function broadcastToRootContentPages(msg: BackgroundMessage): void {
  const rootKeys = Object.keys(content_ports).filter(
    k => k.startsWith('azad_inject'));

  const rootPorts = rootKeys.map(rk => content_ports[rk]);

  for (const port of rootPorts) {
    try {
      port.postMessage(msg);
    } catch (ex) {
      console.warn('error when sending msg to content port', ex);
    }
  }
}

export async function sendToOneContentPage(msg: BackgroundMessage) {
  const target = await getBestContentPortWithKey();

  if (target) {
    try {
      console.log(`AZAD_DIAGNOSTICS: sendToOneContentPage sending to target port`);
      target.port.postMessage(msg);
    } catch (ex) {
      console.warn(
        'sendToOneContentPage caught', ex, 'when trying to post msg');
    }
  } else {
    console.warn(`AZAD_DIAGNOSTICS: sendToOneContentPage failed! no appropriate content page message port found. Current content_ports keys: ${Object.keys(content_ports).join(', ')}`);
  }
}

function sendToContentPageInSameTab(
  sender: chrome.runtime.MessageSender | undefined,
  msg: BackgroundMessage,
): void {
  const target = tabPorts.rootPortsInTab(content_ports, sender?.tab?.id)[0];

  if (!target) {
    console.warn(
      'sendToContentPageInSameTab: no content page in tab',
      sender?.tab?.id, '- falling back to active tab'
    );
    void sendToOneContentPage(msg);
    return;
  }

  try {
    target.postMessage(msg);
  } catch (ex) {
    console.warn('sendToContentPageInSameTab caught', ex);
  }
}

async function relayToParentOfIframe(
  sender: chrome.runtime.MessageSender,
  msg: RelayToParentMessage,
) {
  const target = tabPorts.rootPortsInTab(content_ports, sender?.tab?.id)[0] ?? null;
  if (target) {
    const nestedMsg = msg.msg;
    console.log('relaying msg to parent', nestedMsg.action, nestedMsg);
    target.postMessage(nestedMsg);
  } else {
    console.warn('relayToParentOfIframe: no parent port found.');
  }
}

function handleMessageFromContentScript(msg: BackgroundMessage, port: chrome.runtime.Port) {
  try {
    console.log('handleMessageFromContentScript handling', msg.action);
    switch (msg.action) {
      case 'fetch_url':
        {
          console.log('initiating fetch_url using iframe', msg);

          iframeWorkerTaskSpecs.set(
            msg.guid,
            msg,
          );
          const active = scrapes.active();
          if (
            active &&
            tabPorts.isPortOwnedByScrape(content_ports, port, active.portKey())
          ) {
            active.addIframeGuid(msg.guid);
          }

          const purpose = msg.purpose ?? 'fetch url';

          sendToContentPageInSameTab(port.sender, {
            action: 'start_iframe_worker',
            guid: msg.guid,
            url: msg.url,
            purpose,
          });
        }
        break;
      case 'statistics_update':
        {
          const active = scrapes.active();
          const fromActiveScrape =
            !active ||
            tabPorts.isPortOwnedByScrape(
              content_ports,
              port,
              active.portKey(),
              active.kind === 'transactions',
            );

          if (control_port && fromActiveScrape) {
            try {
              // Evaluated implicitly now because of structural StatisticsUpdateMessage definition
              control_port.postMessage(msg);
            } catch (ex) {
              console.debug(
                'cannot post stats msg to non-existent control port');
            }
          }

          const statsMap = msg.statistics as Record<string, number> | undefined;
          if (active && fromActiveScrape && statsMap) {
            if (active.kind === 'transactions' && msg.purpose === 'transactions') {
              const pages = statsMap.PAGE_COUNT ?? 0;
              const found = statsMap.COMPLETED_COUNT ?? 0;
              if (
                active.updateProgress({
                  phase: `scraping transactions (page ${pages}, ${found} found)`,
                  completed: found,
                })
              ) {
                publishScrapeState(active.snapshot());
              }
            } else if (active.kind === 'orders' && msg.purpose !== 'transactions') {
              const completed =
                (statsMap.COMPLETED_COUNT ?? 0) + (statsMap.CACHE_HIT_COUNT ?? 0);
              const total =
                completed +
                (statsMap.QUEUED_COUNT ?? 0) +
                (statsMap.RUNNING_COUNT ?? 0);
              if (
                total > 0 &&
                active.updateProgress({
                  phase: `fetching ${active.tableType} (${completed}/${total} requests complete)`,
                  completed,
                  total,
                })
              ) {
                publishScrapeState(active.snapshot());
              }
            }
          }
        }

        break;
      case 'get_iframe_task_instructions':
        {
          if (!iframeWorkerTaskSpecs.has(msg.guid)) {
            console.error('I have no instruction for guid:', msg.guid);
            break;
          }

          const instructions = iframeWorkerTaskSpecs.get(msg.guid);
          if (instructions) {
            port.postMessage(instructions);
          }
        }

        break;
      case 'keepalive':
        console.debug('got keepalive');
        break;
      case 'scrape_complete':
        if (msg.scrape_id) {
          const ownerPortKey = scrapes.getActive(msg.scrape_id)?.portKey() ?? null;
          const completed = scrapes.complete(msg.scrape_id);
          console.log(
            `scrape_complete for ${msg.scrape_id}: ${completed ? 'COMPLETED' : 'ignored (not active)'}`
          );
          if (completed) {
            stopScrapeWatchdog();
            publishScrapeState(completed, ownerPortKey);
          }
        }
        break;
      case 'transactions':
        console.log('forwarding transactions');
        {
          const scrapeId =
            typeof msg.scrape_id === 'string' ? msg.scrape_id : undefined;
          const targetScrape = scrapeId
            ? scrapes.getActive(scrapeId)
            : scrapes.active();

          if (scrapeId && !targetScrape) {
            console.log(
              `dropping stale transactions for inactive scrape ${scrapeId}`
            );
            break;
          }

          const ownerPortKey = targetScrape?.portKey();
          const ownerPort = ownerPortKey ? content_ports[ownerPortKey] : null;
          if (ownerPort) {
            try {
              ownerPort.postMessage(msg);
            } catch (ex) {
              console.warn('failed to post transactions to owning port', ex);
              sendToContentPageInSameTab(port.sender, msg);
            }
          } else {
            sendToContentPageInSameTab(port.sender, msg);
          }
        }
        break;
      case 'relay_to_parent':
        if (
          msg.msg.action === 'remove_iframe_worker' &&
          typeof msg.msg.guid === 'string'
        ) {
          scrapes.active()?.removeIframeGuid(msg.msg.guid);
        }
        if (port.sender) {
          relayToParentOfIframe(port.sender, msg);
        }

        break;
      case 'remote_log_with_user_id':
        (
          async () => {
            const userId = await extpay.getLoginId();
            const encryptedUserId = crypto.encrypt(userId);
            const logMsg = msg.log_msg;
            logMsg.userid = encryptedUserId;
            await remoteLog.log(logMsg);
          }
        )();
        break;
      default:
        console.debug('unknown action: ' + (msg as BackgroundMessage).action);
        break;
    }
  } catch(e) {
    console.error(
      'handleMessageFromContentScript caught', e, 'while handling', msg);
  }
}

async function handleMessageFromControl(msg: BackgroundMessage) {
  try {
    console.log('handleMessageFromControl handling', msg);
    switch (msg.action) {
      case 'scrape_years':
      case 'scrape_range':
        {
          const table_type = msg.table_type || 'orders';
          const isTransactions = table_type == 'transactions';
          const guid = isTransactions ? uuidv4() : undefined;
          const label = describeScrape(msg);
          const started = scrapes.tryStart(
            label,
            isTransactions ? 'transactions' : 'orders',
            guid,
            table_type,
          );

          if (!started.ok) {
            console.warn(
              `Refusing scrape (${label}): scrape ${started.active.id} (${started.active.label}) is already running`
            );
            postControlMessage({
              action: 'scrape_refused',
              active_label: started.active.label,
              scrape: started.active,
            });
            break;
          }

          if (started.expired) {
            handleExpiredScrape(started.expired);
          }

          const scrape = started.scrape;
          const scrapeId = scrape.id;
          ensureScrapeWatchdog();
          publishScrapeState(scrape.snapshot());

          const target = await getBestContentPortWithKey();

          if (!target) {
            console.warn(
              `AZAD_DIAGNOSTICS: no appropriate content page port found for scrape ${scrapeId}; failing scrape`
            );
            const failed = scrapes.fail(scrapeId, 'no Amazon tab found');
            if (failed) {
              stopScrapeWatchdog();
              publishScrapeState(failed);
            }
            break;
          }

          if (!scrapes.getActive(scrapeId) || !scrape.bindPort(target.key)) {
            console.log(
              `scrape ${scrapeId} was cleared before dispatch; not starting`
            );
            break;
          }

          publishScrapeState(scrape.snapshot(), target.key);

          try {
            if (isTransactions && guid) {
              const purpose = 'scrape transactions';

              const updatedMsg: ScrapeMessage = {
                ...msg,
                action: 'scrape_transactions',
                client: 'Azad UI',
                guid: guid,
                scrape_id: scrapeId,
              };

              const url = '/cpe/yourpayments/transactions';

              iframeWorkerTaskSpecs.set(guid, updatedMsg);

              target.port.postMessage(
                {action: 'start_iframe_worker', url, guid, purpose}
              );
              scrape.markRunning('scraping transactions');
            } else {
              const taggedMsg: ScrapeMessage = {
                ...msg,
                scrape_id: scrapeId,
              };
              console.debug('forwarding:', taggedMsg);
              target.port.postMessage(taggedMsg);
              scrape.markRunning(`fetching ${scrape.tableType}`);
            }
            publishScrapeState(scrape.snapshot(), target.key);
          } catch (ex) {
            console.warn(
              'handleMessageFromControl caught', ex, 'when dispatching scrape; failing scrape'
            );
            const failed = scrapes.fail(scrapeId, 'dispatch failed');
            if (failed) {
              stopScrapeWatchdog();
              publishScrapeState(failed, target.key);
            }
          }
        }

        break;
      case 'check_feature_authorized':
        handleAuthorisationRequest(msg, control_port);
        break;
      case 'show_payment_ui':
        console.log('got show_payment_ui request');
        extpay.display_payment_ui();
        break;
      case 'show_extpay_login_ui':
        console.log('got show_extpay_login_ui request');
        extpay.display_login_page();
        break;
      case 'show_extpay_console':
        console.log('got show_extpay_console request');
        extpay.display_console();
        break;
      case 'clear_cache':
        await cachestuff.clearAllCachesInBackground();
        broadcastToRootContentPages(msg);
        break;
      case 'force_logout':
        broadcastToRootContentPages(msg);
        break;
      case 'abort':
        {
          const aborted = scrapes.abort();
          stopScrapeWatchdog();
          console.log(
            'abort received: scrape aborted',
            aborted ? `(was ${aborted.snapshot.id}: ${aborted.snapshot.label})` : '(was idle)'
          );
          broadcastToRootContentPages(msg);
          for (const guid of aborted?.iframeGuids ?? []) {
            broadcastToRootContentPages({
              action: 'remove_iframe_worker',
              guid,
            });
          }
          if (aborted) {
            publishScrapeState(aborted.snapshot, aborted.ownerPortKey);
          }
        }
        break;
      default:
        console.warn('unknown action: ' + (msg as BackgroundMessage).action);
        break;
    }
  } catch(e) {
    console.error('handleMessageFromControl caught', e, 'while handling', msg);
  }
}

function registerConnectionListener() {
  chrome.runtime.onConnect.addListener((port) => {
    console.log('new connection from ' + port.name);
    const portNamePrefix = port.name.split(':')[0];

    switch (portNamePrefix) {
      case 'azad_inject':
      case 'azad_iframe_worker':
        {
          const portKey = tabPorts.getContentPortKey(port);
          console.log('adding content port', portKey);
          content_ports[portKey] = port;

          port.onDisconnect.addListener(() => {
            const key = tabPorts.getContentPortKey(port);

            if (key != null && typeof(key) != 'undefined') {
              if (content_ports[key] !== port) {
                console.log('ignoring disconnect for superseded port', key);
                return;
              }

              console.log('removing disconnected port', key);
              delete content_ports[key];
              const failed = scrapes.failForPort(key, 'tab disconnected');
              if (failed) {
                stopScrapeWatchdog();
                console.log(
                  `failed scrape ${failed.snapshot.id} (${failed.snapshot.label}) on port disconnect`
                );
                publishScrapeState(failed.snapshot);
              }
            }
          });

          port.onMessage.addListener((msg) => {
            handleMessageFromContentScript(msg as BackgroundMessage, port);
          });
        }

        break;
      case 'azad_control':
        control_port = port;

        port.onDisconnect.addListener(() => {
          if (control_port === port) {
            control_port = null;
          }
        });

        {
          const active = scrapes.active();
          if (active) {
            postControlMessage({
              action: 'scrape_state',
              scrape: active.snapshot(),
            });
          }
        }

        port.onMessage.addListener(async (msg) => {
          handleMessageFromControl(msg as BackgroundMessage);
        });

        break;

      default:
        console.warn('unknown port name: ' + port.name);
    }
  });
}

function registerRightClickActions() {
  try {
    chrome.contextMenus.create({
      id: 'save_order_debug_info',
      title: 'save order debug info',
      contexts: ['link'],
    });
  } catch (ex) {
    // Catch but otherwise do nothing other than log, because if the menu item
    // has already been registered, we still want the rest of this function
    // to run.
    console.log(ex);
  }

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    console.log('context menu item: ' + info.menuItemId + ' clicked;');

    if (info.menuItemId == 'save_order_debug_info') {
      for (const paramName of ['orderID', 'search']) {
        const regex = new RegExp(`^.*${paramName}=([0-9A-Z-]*)(?:&.*)?$`);
        const match = info?.linkUrl?.match(regex);

        if (match) {
          const order_id = match[1];

          console.log(`requesting dump_order_detail for  ${order_id}`);

          const dumpMsg: BackgroundMessage = {
            action: 'dump_order_detail',
            order_id: order_id,
          };
          const targetPort = tabPorts.rootPortsInTab(content_ports, tab?.id)[0];
          if (targetPort) {
            try {
              targetPort.postMessage(dumpMsg);
            } catch (ex) {
              console.warn('failed to post dump_order_detail to clicked tab', ex);
            }
          } else {
            void sendToOneContentPage(dumpMsg);
          }

          return;
        }
      }

      console.warn(
        `failed to find an order id in ${info?.linkUrl}, ` +
        'so cannot dump order detail');
    }
  });
}

function registerMessageListener() {
  chrome.runtime.onMessage.addListener((request, sender) => {
    console.log(
      sender.tab
        ? 'from a content script:' + sender.tab.url
        : 'from the extension'
    );
    switch (request.action) {
      case 'remove_cookie':
        chrome.cookies.remove(
          {
            url: request.cookie_url,
            name: request.cookie_name,
          },
          () => console.log(
            'removed cookie ' + request.cookie_url + ' ' + request.cookie_name
          )
        );
        break;
      case 'open_tab':
        console.log('opening: ' + request.url);
        chrome.tabs.create({ url: request.url });
        break;
      default:
        console.debug('ignoring action: ' + request.action);
    }
  });
}

async function handleAuthorisationRequest(
  msg: CheckFeatureAuthorizedMessage,
  control_port: msg.ControlPort | null
): Promise<void> {
  const ext_pay_authorised = await extpay.check_authorised();

  const authorised = msg.feature_id == 'premium_preview' ?
    ext_pay_authorised :
    false;

  settings.storeBoolean('preview_features_enabled', authorised);

  try {
    control_port?.postMessage({
      action: 'authorisation_status',
      authorisation_status: authorised,
    });
  } catch(ex) {
    const e = ex!.toString();

    if (!(e as string).includes('disconnected')) {
      throw ex;
    }
  }
}

function registerVersionUpdateListener() {
  chrome.runtime.onInstalled.addListener((details) => {
    console.log(
      `Chrome onInstalled (${details.reason}): clearing AZAD cache entries` +
        ' directly from background storage so existing cached data cannot' +
        ' conflict with the new version.'
    );

    void cachestuff.clearAllCachesInBackground();
  });
}

cachestuff.registerCacheListenerInBackgroundPage();
registerVersionUpdateListener();
registerConnectionListener();
registerRightClickActions();
registerMessageListener();
