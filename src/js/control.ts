/* Copyright(c) 2019 Philip Mulcahy. */

'use strict';

import $ from 'jquery';
import * as settings from './settings';
import * as util from './util';
import * as git_hash from '../generated/git_hash';
import * as periods from './periods';
import { ScrapeSnapshot, ScrapeState } from './scrape';

interface BackgroundMessage {
  action: string;
  statistics?: {
    QUEUED_COUNT: number;
    RUNNING_COUNT: number;
    [key: string]: number;
  };
  purpose?: string;
  authorisation_status?: boolean;
  active_label?: string;
  scrape?: ScrapeSnapshot;
}

$(document).ready(function() {
  $('body').on(
    'click',
    'a',
    function(event: JQuery.ClickEvent) {
      const a: HTMLAnchorElement = event.currentTarget as HTMLAnchorElement;
      const href: string|null = a.getAttribute('href');
      if (href !== null && typeof(href) != 'undefined') {
        chrome.tabs.create({url: href});
      }
      return false;
    }
  );
});

function updateStateText(state_string: string) {
  console.log('updateStateText', state_string);
  $('#azad_state').text(state_string);
}

function activateIdle(): void {
  console.log('activateIdle');
  actionsShowOnly(['azad_clear_cache', 'azad_force_logout', 'azad_hide_controls']);
}

function activateScrapingUI(years: number[] | string | undefined): void {
  console.log('activateScrapingUI');
  actionsShowOnly(['azad_stop', 'azad_hide_controls']);
  try {
    const yearsText = typeof years !== 'undefined'
      ? (Array.isArray(years) ? years.join(',') : years)
      : '';
    updateStateText('scraping ' + yearsText);
  } catch (ex) {
    console.log('control.activateScrapingUI blew up with: ', ex);
  }
}

function activateDone(purpose: string | undefined): void {
  console.log('activateDone');
  actionsShowOnly([
    'azad_clear_cache', 'azad_force_logout', 'azad_hide_controls'
  ]);
  updateStateText(purpose || '');
}

function actionsShowOnly(button_ids: string[]): void {
  $('.azad_action').addClass('hidden');
  button_ids.forEach( id => $('#' + id).removeClass('hidden') );
}

function showNormalPage(): void {
  pagesShowOnly(['azad_page_actions', 'azad_page_default']);
}

function showExtensionPay(): void {
  pagesShowOnly(['azad_page_actions', 'azad_page_extensionpay']);
}

function pagesShowOnly(button_ids: string[]): void {
  $('.azad_control_page').addClass('hidden');
  button_ids.forEach( id => $('#' + id).removeClass('hidden') );
}

function handleScrapeState(scrape: ScrapeSnapshot): void {
  switch (scrape.state) {
    case ScrapeState.STARTING:
    case ScrapeState.RUNNING:
      activateScrapingUI(scrape.label);
      if (scrape.progress.phase) {
        updateStateText(`${scrape.label}: ${scrape.progress.phase}`);
      }
      break;
    case ScrapeState.COMPLETED:
      activateDone(scrape.label);
      break;
    case ScrapeState.ABORTED:
      activateIdle();
      updateStateText('Scrape cancelled');
      break;
    case ScrapeState.FAILED:
      activateIdle();
      updateStateText(
        scrape.error ? `Scrape failed: ${scrape.error}` : 'Scrape failed'
      );
      break;
  }
}

let background_port: chrome.runtime.Port|null = null;
function connectToBackground() {
  console.log('connectToBackground');

  // @ts-expect-error: tsc objects to null first parameter for connect();
  background_port = chrome.runtime.connect(null, { name: 'azad_control' });

  background_port.onDisconnect.addListener(() => {
    console.warn('AZAD_DIAGNOSTICS: control.ts background_port disconnected');
  });

  background_port.onMessage.addListener( (msg: BackgroundMessage) => {
    switch(msg.action) {
      case 'statistics_update':
        console.info('control got statistics update');
        if (msg.statistics) {
          const text = Object.entries(msg.statistics)
          .map(([k,v]) => {return k + ':' + v;})
          .join('; ');
          $('#azad_statistics').text(text);
        }
        break;
      case 'authorisation_status':
        {
          console.info('control got authorisation_status message');
          const authorised = msg.authorisation_status ?? false;
          handleAuthorisationMessage(authorised);
        }
        break;
      case 'scrape_state':
        if (msg.scrape) {
          console.info('control got scrape_state message:', msg.scrape.state);
          handleScrapeState(msg.scrape);
        }
        break;
      case 'scrape_refused':
        {
          const activeLabel = msg.active_label || 'another scrape';
          console.info('control got scrape_refused message:', activeLabel);
          activateScrapingUI(activeLabel);
          updateStateText(`Already scraping ${activeLabel} — click Stop to cancel`);
        }
        break;
      default:
        console.warn('unknown action: ' + msg.action);
    }
  });

  background_port.postMessage(
    {action: 'check_feature_authorized', feature_id: 'premium_preview'});
}

function startPeriodsLoop(): void {
  let oldPeriods: number[] = [];

  async function checkPeriods(): Promise<void> {
    const newPeriods: number[] = await periods.getPeriods(true);

    if (!util.arrayEquals(newPeriods, oldPeriods)) {
      const months = newPeriods.filter(p => (p <= 12));
      const years = newPeriods.filter(p => (p >= 2000));
      oldPeriods = newPeriods;
      showMonthsButtons(months);
      showYearButtons(years);
    }
  }

  checkPeriods();
  setInterval(checkPeriods, 1000);
}

function handleAuthorisationMessage(authorised: boolean): void {
  const authorised_html = authorised ?
    'Preview/Premium features <b>enabled</b>' :
    'Preview/Premium features <b>disabled</b>';

  $('#azad_extensionpay_status').html(authorised_html);
}

function postToBackground(msg: Record<string, unknown>, label: string): void {
  if (!background_port) {
    console.warn(`${label}: background_port not set`);
    return;
  }

  try {
    console.log(label);
    background_port.postMessage(msg);
  } catch (ex) {
    console.warn(`${label} failed:`, ex);
  }
}

function registerActionButtons() {
  try {
    const simpleActions: [string, string, string][] = [
      ['#azad_clear_cache', 'clear_cache', 'clear cache clicked'],
      ['#azad_force_logout', 'force_logout', 'force logout clicked'],
      ['#azad_payment_ui_button', 'show_payment_ui', 'show payment UI clicked'],
      ['#azad_extpay_login_button', 'show_extpay_login_ui', 'show extpay login clicked'],
      ['#azad_extpay_console_button', 'show_extpay_console', 'show extpay console clicked'],
    ];

    for (const [selector, action, label] of simpleActions) {
      $(selector).on('click', () => postToBackground({ action }, label));
    }

    $('#azad_stop').on('click', () => {
      console.log('stop clicked');
      handleStopClick();
    });

    $('#azad_hide_controls').on('click', () => {
      console.log('closing popup');
      window.close();
    });
  } catch(ex) {
    console.warn('registerActionButtons caught: ' + ex);
  }
}

function registerPageButtons(): void {
  showNormalPage();
  $('#azad_switch_extensionpay').on('click', () => {
    showExtensionPay();
  });

  $('#azad_switch_default').on('click', () => {
    showNormalPage();
  });
}

function renderPeriodButtons(
  buttonClass: string,
  values: number[],
  formatLabel: (v: number) => string,
  handler: (evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) => Promise<void>,
): void {
  $(`.${buttonClass}`).remove();
  values.forEach(v => {
    $('#azad_year_list').append(
      `<button class="${buttonClass}" value="${v}">${formatLabel(v)}</button>`
    );
  });
  $(`.${buttonClass}`).on('click', handler);
}

function showYearButtons(years: number[]) {
  console.log('show year buttons', years);
  maybeShowMissingYearsMessage(years.length > 0);
  renderPeriodButtons(
    'azad_year_button',
    years.sort().reverse(),
    year => String(year),
    handleYearClick,
  );
}

function maybeShowMissingYearsMessage(gotSomeYears: boolean) {
  document
    .getElementById('azad_year_missing_message')!
    .innerHTML = gotSomeYears ?
      '' :
      '<span>No scrapeable years found. ' +
      'It is likely you don\'t have a tab open that ' +
      'can see your amazon orders or it hasn\'t had enough time to find the ' +
      'available years yet. ' +
      'It needs to be open on your chosen ' +
      'amazon country site, <b>and</b> logged in to your account.</span>' +
      '<br/>' +
      'See <a href="https://github.com/philipmulcahy/azad/issues/280">' +
      'this article</a> for more.';
}

function showMonthsButtons(month_counts: number[]): void {
  console.log('show month buttons', month_counts);
  renderPeriodButtons(
    'azad_months_button',
    month_counts.sort(),
    month_count => `${month_count}m`,
    handleMonthsClick,
  );
}

async function startScrape(
  uiLabel: number[],
  payload: Record<string, unknown>,
  logLabel: string,
): Promise<void> {
  activateScrapingUI(uiLabel);
  const tableType = await settings.getString('azad_table_type');
  postToBackground(
    {
      ...payload,
      table_type: tableType,
      client: 'Azad UI',
    },
    logLabel,
  );
}

async function handleYearClick(evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) {
  const button = evt.target as HTMLButtonElement;
  const year: number = parseInt(button.value);
  const years: number[] = [year];
  await startScrape(
    years,
    { action: 'scrape_years', years },
    `sending scrape_years ${year} message`,
  );
}

function setVersion() {
  const elem = document.getElementById('azad_version');
  if (!elem) {
    return;
  }

  const text = git_hash.text();
  elem.textContent = text;
}

async function handleMonthsClick(evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) {
  const button = evt.target as HTMLButtonElement;
  const month_count = Number(button.value);
  const end_date = new Date();
  const start_date = util.subtract_months(end_date, month_count);
  await startScrape(
    [month_count],
    { action: 'scrape_range', start_date, end_date },
    `sending scrape_range ${start_date} ${end_date} message`,
  );
}

function handleStopClick() {
  postToBackground({ action: 'abort' }, 'sending abort message');
  activateIdle();
  updateStateText('Scrape cancelled');
}

function init() {
  settings.startMonitoringSettingsStorage();
  settings.initialiseUi();
  settings.registerTableTypeRadioButtons();
  console.log('init');
  setVersion();
  activateIdle();
  connectToBackground();
  registerActionButtons();
  registerPageButtons();
  startPeriodsLoop();
}

$(document).ready( () => init() );
