/* Copyright(c) 2019-2021 Philip Mulcahy. */

import * as azad_item from '../../js/item';
import * as azad_order from '../../js/order';
import * as statistics from '../../js/statistics';
import {dateToDateIsoString} from '../../js/date';
import * as order_data from '../fake_order';
import process from 'process';
import * as util from '../../js/util';

interface ITestResult {
  test_id: string;
  passed: boolean;
  defects: string[];
}

function canonicalItemKey(item: azad_item.IItem): string {
  const sorted: Record<string, unknown> = {};
  const record = item as unknown as Record<string, unknown>;
  Object.keys(record).sort().forEach(k => {
    sorted[k] = record[k];
  });
  return JSON.stringify(sorted).toLowerCase();
}

function diffItemLists(
  expected: azad_item.IItem[],
  actual: azad_item.IItem[],
): { missing: azad_item.IItem[]; unexpected: azad_item.IItem[] } {
  const expectedCounts = new Map<string, { item: azad_item.IItem; count: number }>();
  const actualCounts = new Map<string, { item: azad_item.IItem; count: number }>();

  for (const item of expected) {
    const key = canonicalItemKey(item);
    const entry = expectedCounts.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      expectedCounts.set(key, { item, count: 1 });
    }
  }

  for (const item of actual) {
    const key = canonicalItemKey(item);
    const entry = actualCounts.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      actualCounts.set(key, { item, count: 1 });
    }
  }

  const missing: azad_item.IItem[] = [];
  for (const [key, { item, count }] of expectedCounts) {
    const actualCount = actualCounts.get(key)?.count ?? 0;
    for (let i = actualCount; i < count; i += 1) {
      missing.push(item);
    }
  }

  const unexpected: azad_item.IItem[] = [];
  for (const [key, { item, count }] of actualCounts) {
    const expectedCount = expectedCounts.get(key)?.count ?? 0;
    for (let i = expectedCount; i < count; i += 1) {
      unexpected.push(item);
    }
  }

  return { missing, unexpected };
}

function sortRecordKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  Object.keys(obj).sort().forEach(k => {
    sorted[k] = obj[k];
  });
  return sorted;
}

async function testOneOrderTarget(
    target: order_data.ITestTarget
): Promise<ITestResult> {
  const result: ITestResult = {
    test_id: 'ORDER_SCRAPE_' +
             target.site + '_' +
             target.order_id + '_' +
             target.scrape_date,
    passed: false,
    defects: [],
  };

  console.log('testing:', target.site, target.order_id);

  const maybe_order: azad_order.IOrder | null = order_data.orderFromTestData(
    target.order_id,
    target.scrape_date,
    target.site
  );

  if (maybe_order == null ) {
    return Promise.reject('could not create order');
  }

  const order = maybe_order as azad_order.IOrder;

  // 2023-07 reinstate legacy items property.
  (order as unknown as Record<string, unknown>)['items'] = () => azad_order.get_legacy_items(order);

  const expected = order_data.expectedFromTestData(
    target.order_id,
    target.scrape_date,
    target.site
  );

  const keys = Object.keys(expected);

  async function validateKey(key: string): Promise<void> {
    try {
      let expected_value = util.defaulted(expected[key], '');
      const actual_value_promise = (order as unknown as Record<string, () => Promise<unknown>>)[key]();
      let actual_value = await actual_value_promise;
      console.log('key:', key, expected_value, actual_value);

      if ( key.toLowerCase().includes('date') ) {
        actual_value = dateToDateIsoString(actual_value as Date);
      }

      if ( key == 'items' ) {
        expected_value = sortRecordKeys(expected_value as Record<string, unknown>);
        actual_value = sortRecordKeys(actual_value as Record<string, unknown>);
      }

      if ( key == 'item_list' ) {
        const strip_uninteresting_fields = (
          item_list: azad_item.IItem[]
        ): azad_item.IItem[] => {
          item_list.forEach( item => {
            [
              'order_date', 'order_id', 'order_detail_url', 'order_header'
            ].forEach( key => {
              delete (item as unknown as Record<string, unknown>)[key];
            });
          });
          return item_list;
        };

        const expected_items = strip_uninteresting_fields(
          expected_value as azad_item.IItem[]
        );

        const actual_items = strip_uninteresting_fields(
          actual_value as azad_item.IItem[]
        );

        const diff = diffItemLists(expected_items, actual_items);
        if ( diff.missing.length > 0 || diff.unexpected.length > 0 ) {
          const parts: string[] = [];
          if ( diff.missing.length > 0 ) {
            parts.push('missing expected ' + JSON.stringify(diff.missing));
          }
          if ( diff.unexpected.length > 0 ) {
            parts.push('unexpected actual ' + JSON.stringify(diff.unexpected));
          }
          result.defects.push(`${key} mismatch: ${parts.join('; ')}`);
        }
        return;
      }
      if ( key == 'shipments' ) {
        type ShipmentLike = { items: azad_item.IItem[] };
        const normalizeShipments = (shipments: ShipmentLike[]) => {
          shipments.forEach( shipment => {
            shipment.items.forEach( item => {
              delete (item as unknown as Record<string, unknown>)['order_header'];
            });
            shipment.items.sort((a, b) =>
              canonicalItemKey(a).localeCompare(canonicalItemKey(b))
            );
          });
        };
        normalizeShipments(expected_value as ShipmentLike[]);
        normalizeShipments(actual_value as ShipmentLike[]);
      }

      const actual_string = JSON.stringify(actual_value).toLowerCase();
      const expected_string = JSON.stringify(expected_value).toLowerCase();

      if ( actual_string != expected_string ) {
        const msg = key + ' should be ' + expected_string +
          ' but we got ' + actual_string;

        result.defects.push(msg);
      }
    } catch(ex) {
      console.error(ex!.toString());
      result.defects.push(`${key}: ${ex!.toString()}`);
    }
  }

  const key_validation_promises = keys.map(validateKey);

  return Promise.all(key_validation_promises).then( () => {
    if (result.defects.length == 0) {
      result.passed = true;
    }

    return result;
  });
}

// exported to satisfy @typescript-eslint/no-unused-vars unless filters below are active
export function byOrderId(orderId: string) {
  return (target: order_data.ITestTarget) => target.order_id == orderId;
}

async function runAllOrderTests():  Promise<ITestResult[]> {
  const targets = order_data.discoverTestData()
    // .filter(byOrderId('002-9651082-1715432'))  // @philipmulcahy amazon.com
    // .filter(byOrderId('026-5653597-4769168'))  // @philipmulcahy
    // .filter(byOrderId('111-0193776-6839441'))  // @ronindesign
    // .filter(byOrderId('111-0787567-2053055'))  // @rwstarkey
    // .filter(byOrderId('111-2830238-7935455'))  // @arnie-lang
    // .filter(byOrderId('111-4563007-4720250'))  // aafayed (has search and replaced heavily for privacy - treat html with suspicion)
    // .filter(byOrderId('111-6654974-2451435'))  // aafayed
    // .filter(byOrderId('111-7327625-5652241'))  // @alfredoagg
    // .filter(byOrderId('112-1097135-4205023'))
    // .filter(byOrderId('113-4198310-3169868'))  // @Douglasklion
    // .filter(byOrderId('112-4839511-0466649'))  // @arnie-lang
    // .filter(byOrderId('113-7976893-2567424'))  // @funlap
    // .filter(byOrderId('114-0199479-3410664'))
    // .filter(byOrderId('114-0571216-2380247'))  // @Sunshine-Oh-My
    // .filter(byOrderId('114-2140650-5679427'))
    // .filter(byOrderId('114-3539224-5901069'))
    // .filter(byOrderId('114-5123493-8741858'))  // Eric Corbin
    // .filter(byOrderId('202-0527784-8125937'))  // @philipmulcahy first dynamic html fetch of list_html
    // .filter(byOrderId('202-1048401-1481922'))  // @philipmulcahy
    // .filter(byOrderId('202-5402176-6145909'))  // Chris Lambert-Shiels #354 fired-and-forgotten 2025-09
    // .filter(byOrderId('202-7225797-3968301'))
    // .filter(byOrderId('203-3119409-7380334'))  // @philipmulcahy
    // .filter(byOrderId('203-5043319-1160320'))
    // .filter(byOrderId('203-5431933-7437105'))  // @philipmulcahy
    // .filter(byOrderId('203-6059583-9048313'))  // @philipmulcahy
    // .filter(byOrderId('204-1776211-0905112'))  // @philipmulcahy
    // .filter(byOrderId('205-1380848-8821960'))  // Chris Lambert-Shiels #353 fired-and-forgotten 2025-09
    // .filter(byOrderId('205-7528990-3423569'))
    // .filter(byOrderId('206-1563844-4321133'))
    // .filter(byOrderId('249-0382082-2380604'))  // @leyton01 amazon.com.au
    // .filter(byOrderId('302-1216490-4418760'))  // @Axelb1971 amazon.de
    // .filter(byOrderId('701-0109921-6873001'))  // @lstn amazon.ca
    // .filter(byOrderId('701-0324843-0325833'))  // @hadsie amazon.ca
    // .filter(byOrderId('701-6985978-3679428'))  // @belilan
    // .filter(byOrderId('702-0959775-1855435'))  // @freddyboy1974
    // .filter(byOrderId('702-7505549-3590660'))  // @belilan
    // .filter(byOrderId('D01-0566133-8319068'))  // @philipmulcahy
    // .filter(byOrderId('D01-1411651-9583045'))  // @philipmulcahy
    // .filter(byOrderId('D01-1683968-9307841'))  // @philipmulcahy
    // .filter(byOrderId('D01-4607619-0755448'))  // @danniboy
    // .filter(byOrderId('D01-8755888-0539825'))
  ;

  const results_promises = targets.map(testOneOrderTarget);
  const results = await Promise.all(results_promises);
  return results;
}

async function main() {
  const results = await runAllOrderTests();
  const badResults = results.filter(r => (!r.passed) || (r.defects.length != 0));
  const badOrderCount = badResults.length;
  const defectCount = badResults.map(r => r.defects).flat().length;
  const returnCode = Math.max(badOrderCount, defectCount);
  process.stdout.write(`Counters:\n${statistics.Counters.stats.toString()}\n`);
  process.stdout.write(`Results:\n${JSON.stringify(results, null, 2)}\n`);
  process.stderr.write(`BadResults:\n${JSON.stringify(badResults)}\n`);
  process.exit(returnCode);
}

main();
