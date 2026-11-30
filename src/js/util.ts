/* Copyright(c) 2016-2021 Philip Mulcahy. */

'use strict';

export function defaulted<T>(
    value: T | null | undefined,
    def_value: T
): T {
    if (value != null && typeof(value) !== 'undefined') {
        return value;
    }
    return def_value;
}

// Returns def_value if callable throws or returns null/undefined,
// else returns the result of callable.
export function defaulted_call<T>(
    callable: ()=>(T | null | undefined),
    def_value: T
): T {
    try {
      const value = callable();
      if (value != null && typeof(value) !== 'undefined') {
          return value;
      }
    }
    catch (ex) {
      console.log('util.defaulted_call caught ', ex);
    }
    return def_value;
}

export function parseStringToDOM(html: string) {
    if ( typeof(DOMParser) !== 'undefined' ) {
        // We're in a browser:
        const parser = new DOMParser();
        return parser.parseFromString( html, 'text/html' );
    } else {
        // DOMParse not present in node.js, so we need to get our own: jsdom.
        // We don't use jsdom all the time, because it in turn requires the
        // fs module which isn't available in browsers. (This was difficult
        // to debug!).
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const jsdom = require('jsdom');  // eslint-disable-line no-undef
        return new jsdom.JSDOM(html).window.document;
    }
}

function clean_mixed_decimal_separators(number_string: string): string {
  if (number_string.includes(',') && number_string.includes('.')) {
    const seps = number_string.replace(/[^.,]/g, '');
    const last = seps.substr(seps.length-1,1);
    const others = seps.replace(last, '');
    if (others.length != (seps.length-1)) {
      throw Error(number_string + ' has too many ' + last + ' chars.');
    }
    const cleaned = number_string.replace(others[0], '');
    return cleaned;
  }
  return number_string;
}

export const CARD_NAME_REGEX = /([A-Za-z][A-Za-z0-9. ]{2,49})/;
export const CARD_MASKED_DIGITS_REGEX = /([•*]{3,4})/;
export const CARD_LAST_DIGITS_REGEX = /([0-9]{3,4})/;
export const GIFT_CARD_REGEX = /(Amazon Gift Card|Amazon-Geschenkgutschein)/;
export const GRAND_TOTAL_LABEL = 'Grand Total';
export const GIFT_CARD_LABEL = 'Gift Card';
export const GIFT_CERTIFICATE_LABEL = 'Gift Certificate';
export const BUONO_REGALO_LABEL = 'Buono Regalo';

export const CURRENCY_STRINGS = [
  '$', '£', '€', 'AUD', 'CAD', 'EUR', 'GBP', 'USD',
] as const;

export function currencyRegex(): RegExp {
  // \u20ac is Euro symbol (€).
  // Sometimes typing it "properly" seems to break the regular
  // expression.
  return /(?:\u20ac|€|£|\$|AUD|CAD|EUR|GBP|USD)/;
}

export function currencyAmountRegex(): RegExp {
  return new RegExp(`(-? *${currencyRegex().source} *\\d[0-9,.]*)`);
}

export function positiveCurrencyAmountRegex(): RegExp {
  return new RegExp(`${currencyRegex().source}\\s*\\d[\\d,.]*`);
}

function parseToNumber(i: string | number): number {
  try {
    if(typeof i === 'string') {
      const c = clean_mixed_decimal_separators(i);
      if (
        c === 'N/A' ||
        c === '-' ||
        c === ''  ||
        c === 'pending'
      ) {
        return 0;
      } else {
        const cc = c.trim()
                    .replace( new RegExp(`^${currencyRegex().source} *`), '' )
                    .replace( /,/, '.' );
        const ccc = parseFloat(cc);
        return ccc;
      }
    }
    if(typeof i === 'number') {
      return i;
    }
  } catch (ex) {
    console.warn(ex);
  }
  return 0;
}

// Remove the formatting to get integer data for summation
export function floatVal(v: string | number): number {
  const candidate = parseToNumber(v);

  if (isNaN(candidate)) {
    if (typeof(v) === 'string') {
      const altered = (v as string).replace(currencyRegex(), '').trim();

      if(altered != v) {
          return floatVal(altered);
      }
    }
    return 0;
  }

  return candidate;
}

export function isNumeric(n: unknown): boolean {
    const parsed = parseFloat(String(n));
    return !isNaN(parsed) && isFinite(Number(n));
}

export function addButton(
  name: string,
  cb: (this: GlobalEventHandlers, ev: MouseEvent) => unknown,
  button_class: string
) {
    removeButton(name);
    const a = document.createElement('button');
    if(typeof(button_class) === 'undefined') {
        button_class = 'azad_default_button';
    }
    a.innerText = name;
    a.setAttribute('class', button_class);
    a.setAttribute('button_name', name);
    a.onclick = cb;
    document.body.insertBefore(
        a,
        document.body.firstChild
    );
}

export function removeButton(name: string) {
    const elem = document.querySelector('[button_name="' + name + '"]');
    if ( elem !== null ) {
        elem.parentNode!.removeChild(elem);
    }
}

export function clearBody(): void {
    Array.from(document.body.children).forEach(
        function(elem: Element) {
            if (elem.id === 'azad-iframe-box') {
                return;
            }
            if( !(
                elem.hasAttribute('class') &&
                elem.getAttribute('class')!.includes('order_reporter_') &&
                elem.getAttribute('class')!.includes('azad')
            )) {
                document.body.removeChild(elem);
            }
        }
    );
}

export function moneyRegEx(): RegExp {
  return new RegExp(
    `\\s*(-?(${currencyRegex().source})?\\s?(\\d+[.,]\\d\\d))\\s*`
  );
}

export function orderIdRegExp(): RegExp {
  return new RegExp(
    '.*(' +
    [
      // vanilla numeric 3-7-7 with optional leading 'D'
      // 202-5113396-3949156
      '[A-Z0-9]\\d\\d-\\d{7}-\\d{7}',

      // 2025+ amazon fresh hex 8-4-4-12
      // 4a378358-f4f0-445a-87de-111b068ff0fc
      '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',
    ].join('|') +
    ').*'
  );
  // return /.*([A-Z0-9]\d\d-\d{7}-\d{7}).*/;
}

export async function get_settled_and_discard_rejects<T>(
  promises: Promise<T>[]
): Promise<T[]> {
    const maybes = await Promise.allSettled(promises);
    const fulfilled = maybes
      .filter( m => m.status == 'fulfilled' )
      .map( m => (m as PromiseFulfilledResult<T>).value );
    return fulfilled;
}

// Helper for filter_by_async_predicate.
class MappedPredicate<T> {
  subject: T;
  criterion: boolean;

  constructor(subject: T, criterion: boolean) {
    this.subject = subject;
    this.criterion = criterion;
  }
}

// Helper for filter_by_async_predicate.
class MappedPromisedPredicate<T> {
  subject: T;
  criterion_promise: Promise<boolean>;

  constructor(subject: T, criterion_promise: Promise<boolean>) {
    this.subject = subject;
    this.criterion_promise = criterion_promise;
  }

  unified(): Promise<MappedPredicate<T>> {
    return this.criterion_promise.then(
      (criterion: boolean) => new MappedPredicate<T>( this.subject, criterion)
    );
  }
}

export async function filter_by_async_predicate<T>(
  candidates: T[],
  predicate: (t: T) => Promise<boolean>
): Promise<T[]> {
  const promised_mappings: Promise<MappedPredicate<T>>[] = candidates
    .map(c => new MappedPromisedPredicate<T>(c, predicate(c)).unified() );
  const mapped_predicates: MappedPredicate<T>[] = await get_settled_and_discard_rejects(promised_mappings);
  const filtered: T[] = mapped_predicates.filter(mp => mp.criterion).map(mp => mp.subject);
  return filtered;
}

function subtract_one_month(date: Date): Date {
  const result = new Date(date);
  if (result.getMonth() == 0) {
    result.setFullYear(result.getFullYear() - 1);
    result.setMonth(11);
  } else {
    result.setMonth(result.getMonth() - 1);
  }
  return result;
}

export function subtract_months(date: Date, months: number): Date {
  let result = new Date(date);
  for (let i=months; i>0; --i) {
    result = subtract_one_month(result);
  }
  return result;
}

export function is_promise(candidate: unknown): boolean {
  if (candidate === null || typeof candidate !== 'object') {
    return false;
  }
  return 'then' in candidate && typeof (candidate as { then: unknown }).then === 'function';
}

// For text that goes into HTML (element content or a quoted attribute).
// null and undefined (e.g. a field missing from a cached entry) give ''.
export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? '').replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
}

// True for http(s) and relative URLs; false for javascript:, data: and the
// like. Browsers ignore tabs and newlines anywhere in a URL, and leading
// control characters and spaces, so we do too before reading the scheme.
export function isSafeLinkUrl(url: string): boolean {
  const cleaned = url.replace(/[\t\n\r]/g, '').replace(/^[\0- ]+/, '');
  const scheme = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  return !scheme || ['http', 'https'].includes(scheme[1].toLowerCase());
}

// Returns HTML for a link that opens in a new tab.
// url and title come from scraped pages (item titles are sellers' text), so
// both are escaped: a title like '<img src=x onerror=alert(1)>' shows as text.
export function safe_new_tab_link(
  url: string | null | undefined,
  title: string | null | undefined,
): string {
  const u = url ?? '';
  const href = u != '' && isSafeLinkUrl(u) ? u : '#';

  return '<a ' +
         'href="' + escapeHtml(href) + '" ' +
         'target="_blank" ' +
         'rel="noopener noreferrer"' +
         '>' + escapeHtml(title) + '</a>';
}

/**
 * Retrieves an array of all text nodes under a given element.
 * From: stackoverflow.com/questions/10730309/find-all-text-nodes-in-html-page
 *
 * @param { Node } el - The element under which to search for text nodes.
 * @returns { Node[] } An array of text nodes found under the given element.
 */
export function textNodesUnder(el: Node): Text[] {
  const children: Text[] = [];
  const walker = el.ownerDocument!.createTreeWalker(
    el,
    0x4,  // NodeFilter.SHOW_TEXT is undefined in node.js (needed in tests)
  );

  while(walker.nextNode()) {
    children.push(walker.currentNode as Text);
  }
  return children;
}

export function arrayEquals<T>(a: T[], b: T[]) {
  return Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((val, index) => val === b[index]);
}

/**
 * Safely convert any caught exception into a useful, human-readable string.
 * Capture messages, stack traces, objects, and primitives gracefully.
 */
export function stringifyError(ex: unknown): string {
  if (ex === null) return 'null';
  if (ex === undefined) return 'undefined';

  // 1. Handle native or custom Error objects
  if (ex instanceof Error) {
    // If a stack trace exists, it usually contains the message + the stack.
    // Otherwise, fall back to just the message.
    return ex.stack || ex.message || String(ex);
  }

  // 2. Handle plain strings (avoids JSON.stringify's extra literal quotes)
  if (typeof ex === 'string') {
    return ex;
  }

  // 3. Handle numbers, booleans, symbols, etc.
  if (typeof ex !== 'object') {
    return String(ex);
  }

  // 4. Handle plain objects or arrays thrown by accident
  try {
    return JSON.stringify(ex);
  } catch {
    // If the object has a circular reference and JSON.stringify blows up.
    return `[Unserializable Object: ${Object.prototype.toString.call(ex)}]`;
  }
}
