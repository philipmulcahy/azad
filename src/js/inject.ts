/* Copyright(c) 2016-2020 Philip Mulcahy. */

// manifest.json injects this bundle into Amazon pages with all_frames: true,
// so it runs in three frame roles (dispatched in initialiseContentScript()):
//   1. Top-level Amazon page (!isIframe): owns scrape UI, scheduler, and table.
//   2. Azad worker iframe (isWorker): requests and runs a single iframe task.
//   3. Foreign Amazon iframe (isIframe && !isWorker): exits immediately.

'use strict';

import * as azad_order from './order';
import * as azad_table from './table';
import * as banner from './banner';
import {dateToDateIsoString} from './date';
import * as git_hash from '../generated/git_hash';
import * as iframeWorker from './iframe-worker';
import * as notice from './notice';
import * as periods from './periods';
import * as pageType from './page_type';
import * as ports from './ports';
import * as request_scheduler from './request_scheduler';
import { ScrapeSnapshot, ScrapeState } from './scrape';
import * as signin from './signin';
import * as stats from './statistics';
import * as transaction from './transaction';
import * as urls from './url';

let scheduler: request_scheduler.IRequestScheduler | null = null;
let stats_timeout: NodeJS.Timeout | null = null;
let activeScrapeId: string | null = null;
const SITE: string = urls.getSite();
let _stats = new stats.Statistics();

function isCurrentScrape(scrapeId: string | undefined): boolean {
  if (!scrapeId) {
    return true;
  }
  return activeScrapeId === scrapeId;
}

function handleScrapeState(scrape: ScrapeSnapshot): void {
  const statusText = scrape.progress.phase
    ? `${scrape.label}: ${scrape.progress.phase}`
    : scrape.label;

  switch (scrape.state) {
    case ScrapeState.STARTING:
      activeScrapeId = scrape.id;
      azad_table.prepareForScrape(statusText, scrape.kind === 'orders');
      break;
    case ScrapeState.RUNNING:
      if (activeScrapeId !== scrape.id) {
        activeScrapeId = scrape.id;
        azad_table.prepareForScrape(statusText, scrape.kind === 'orders');
      } else {
        banner.updateBannerStatus(statusText);
      }
      break;
    case ScrapeState.COMPLETED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        stopStatsTimeout();
      }
      break;
    case ScrapeState.ABORTED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        stopStatsTimeout();
        banner.updateBannerStatus(`${scrape.label}: cancelled`);
      }
      break;
    case ScrapeState.FAILED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        stopStatsTimeout();
        scheduler?.abort();
        banner.updateBannerStatus(
          scrape.error
            ? `${scrape.label}: failed (${scrape.error})`
            : `${scrape.label}: failed`
        );
      }
      break;
  }
}

function getScheduler(): request_scheduler.IRequestScheduler {
  if (!scheduler) {
    resetScheduler('unknown');
  }

  return scheduler!;
}

function stopStatsTimeout(): void {
  if (stats_timeout) {
    clearTimeout(stats_timeout);
    stats_timeout = null;
  }
}

function setStatsTimeout() {
  const sendStatsMsg = async () => {
    await _stats.publish(ports.getBackgroundPort, getScheduler().purpose());
    azad_table.updateProgressBar(_stats);
  };

  stopStatsTimeout();

  stats_timeout = setTimeout(
    () => {
      setStatsTimeout();
      void sendStatsMsg();
    },
    2000
  );
}

function resetScheduler(purpose: string): void {
  if (scheduler) {
    scheduler.abort();
  }

  _stats = new stats.Statistics();
  scheduler = request_scheduler.create(purpose, ports.getBackgroundPort, _stats);
  setStatsTimeout();
}

async function reportScrapeComplete(scrapeId: string | undefined): Promise<void> {
  if (!scrapeId) {
    return;
  }

  try {
    const bgPort = await ports.getBackgroundPort();
    bgPort?.postMessage({ action: 'scrape_complete', scrape_id: scrapeId });
  } catch (ex) {
    console.warn('failed to report scrape_complete', ex);
  }
}

async function fetchAndShowOrders(
  purpose: string,
  fetchOrders: (
    scheduler: request_scheduler.IRequestScheduler,
  ) => Promise<azad_order.IOrder[]>,
  client: string,
  tableType: string,
  scrapeId?: string,
): Promise<HTMLTableElement | undefined> {
  try {
    if (scrapeId && activeScrapeId !== scrapeId) {
      activeScrapeId = scrapeId;
    }

    resetScheduler(purpose);
    const orderPromises = fetchOrders(getScheduler());

    return await azad_table.display(
      orderPromises,
      tableType,
      true,
      ports.getBackgroundPort,
      client,
      () => isCurrentScrape(scrapeId),
    );
  } finally {
    await reportScrapeComplete(scrapeId);
  }
}

function fetchAndShowOrdersByYears(
  years: number[],
  client: string,
  tableType: string,
  scrapeId?: string,
): Promise<HTMLTableElement | undefined> {
  return fetchAndShowOrders(
    years.join(', '),
    (sched) => azad_order.getOrdersByYear(years, sched, () => true),
    client,
    tableType,
    scrapeId,
  );
}

function fetchAndShowOrdersByRange(
  start_date: Date,
  end_date: Date,
  client: string,
  tableType: string,
  scrapeId?: string,
): Promise<HTMLTableElement | undefined> {
  console.info(`fetchAndShowOrdersByRange(${start_date}, ${end_date})`);
  const purpose =
    `${dateToDateIsoString(start_date)} -> ${dateToDateIsoString(end_date)}`;

  return fetchAndShowOrders(
    purpose,
    (sched) =>
      azad_order.getOrdersByRange(
        start_date,
        end_date,
        sched,
        (d: Date | null): boolean => !!d && d >= start_date && d <= end_date,
      ),
    client,
    tableType,
    scrapeId,
  );
}

async function registerMessageHandler(
  handler: (msg: Record<string, unknown>) => void,
): Promise<chrome.runtime.Port | null> {
  ports.addMessageListener(msg => {
    try {
      handler(msg as Record<string, unknown>);
    } catch (ex) {
      console.error(`msg handler caught ${ex} while processing ${JSON.stringify(msg)}`);
    }
  });

  const bg_port = await ports.getBackgroundPort();
  if (!bg_port) {
    console.warn('no background port in registerMessageHandler()');
  }
  return bg_port;
}

async function initialiseIframeWorker(): Promise<void> {
  const bg_port = await registerMessageHandler(msg => {
    void iframeWorker.handleInstructionsResponse(msg);
  });

  if (bg_port) {
    void iframeWorker.requestInstructions(ports.getBackgroundPort);
  }
  console.log('AZAD_DIAGNOSTICS: inject.ts iframe worker registered with background port');
}

async function initialiseRootPage(): Promise<void> {
  await registerMessageHandler(handleMessageFromBackgroundToRootContentPage);
  console.log('AZAD_DIAGNOSTICS: inject.ts root page registered with background port');

  document.documentElement.setAttribute('data-azad-extension-id', chrome.runtime.id);
  void periods.advertisePeriods();
}

function handleMessageFromBackgroundToRootContentPage(msg: Record<string, unknown>): void {
  const action = msg.action as string;
  switch(action) {
    case 'dump_order_detail':
      resetScheduler('dump_order_detail');
      azad_table.dumpOrderDiagnostics(msg.order_id as string, getScheduler);
      break;
    case 'scrape_years':
      {
        const years = msg.years as number[] | undefined;
        const client = msg.client as string;
        const tableType = (msg.table_type as string) || 'orders';
        const scrapeId = msg.scrape_id as string | undefined;
        if (years) {
          void fetchAndShowOrdersByYears(years, client, tableType, scrapeId);
        } else {
          void reportScrapeComplete(scrapeId);
        }
      }
      break;
    case 'scrape_range':
      {
        const start_date: Date = new Date(msg.start_date as string);
        const end_date: Date = new Date(msg.end_date as string);
        const client = msg.client as string;
        const tableType = (msg.table_type as string) || 'orders';
        const scrapeId = msg.scrape_id as string | undefined;
        void fetchAndShowOrdersByRange(
          start_date,
          end_date,
          client,
          tableType,
          scrapeId,
        );
      }
      break;
    case 'start_iframe_worker':
      {
        const url = urls.normalizeUrl(msg.url as string, urls.getSite());
        iframeWorker.createIframe(url, msg.guid as string, msg.purpose as string);
      }
      break;
    case 'remove_iframe_worker':
      iframeWorker.removeIframeWorker(msg.guid as string);
      break;
    case 'transactions':
      {
        console.log('got transactions', msg.transactions);
        const client = msg.client as string;
        const scrapeId = msg.scrape_id as string | undefined;
        void (async () => {
          try {
            await azad_table.display(
              Promise.resolve(msg.transactions as transaction.Transaction[]),
              'transactions',
              true,
              ports.getBackgroundPort,
              client,
              () => isCurrentScrape(scrapeId),
            );
          } finally {
            await reportScrapeComplete(scrapeId);
          }
        })();
      }
      break;
    case 'clear_cache':
      notice.showNotificationBar(
        'Amazon Order History Reporter Chrome' +
          ' Extension\n\n' +
          'Cache cleared',
        document
      );
      break;
    case 'force_logout':
      signin.forceLogOut('https://' + SITE);
      break;
    case 'scrape_state':
      if (msg.scrape) {
        handleScrapeState(msg.scrape as ScrapeSnapshot);
      }
      break;
    case 'abort':
      activeScrapeId = null;
      stopStatsTimeout();
      if (scheduler) {
        scheduler.abort();
      }
      _stats = new stats.Statistics();
      break;
    default:
      console.debug('inject.ts ignoring msg.action: ' + action);
  }
}

async function initialiseContentScript(): Promise<void> {
  if (pageType.isIframe() && !pageType.isWorker()) {
    return;
  }

  console.log('Amazon Order History Reporter content script initialising');
  console.log(git_hash.text());

  if (pageType.isWorker()) {
    await initialiseIframeWorker();
  } else {
    await initialiseRootPage();
  }
}

initialiseContentScript();
