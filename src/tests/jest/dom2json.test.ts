/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as jsdom from 'jsdom';
import * as dom2json from '../../js/dom2json';

describe('dom2json', () => {
  const origDocument = (globalThis as { document?: unknown }).document;
  const origElement = (globalThis as { Element?: unknown }).Element;
  const origNode = (globalThis as { Node?: unknown }).Node;

  beforeEach(() => {
    const dom = new jsdom.JSDOM('<!doctype html><html><body></body></html>');
    Object.defineProperty(globalThis, 'document', {
      value: dom.window.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Element', {
      value: dom.window.Element,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Node', {
      value: dom.window.Node,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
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

    restore('document', origDocument);
    restore('Element', origElement);
    restore('Node', origNode);
  });

  test('returns null for null node even when called on module namespace', () => {
    expect(dom2json.toJSON(null)).toBeNull();
  });

  test('uses this when called as a method on a Node', () => {
    const div = document.createElement('div');
    div.setAttribute('id', 'box');
    div.textContent = 'hello';

    const json = dom2json.toJSON.call(div, null);
    expect(json).not.toBeNull();
    expect(json!.tagName).toBe('div');
    expect(json!.attributes).toEqual([['id', 'box']]);
  });

  test('filters attributes, excludes element types, and round-trips via toDOM', () => {
    const div = document.createElement('div');
    div.setAttribute('class', 'card');
    div.setAttribute('data-secret', 'ignore');
    div.innerHTML = '<span id="s1">hi</span>';

    const json = dom2json.toJSON(div, new Set(['class', 'id']));
    expect(json).not.toBeNull();
    expect(json!.attributes).toEqual([['class', 'card']]);

    const rebuilt = dom2json.toDOM(json!) as Element;
    expect(rebuilt.tagName.toLowerCase()).toBe('div');
    expect(rebuilt.getAttribute('class')).toBe('card');
    expect(rebuilt.getAttribute('data-secret')).toBeNull();
    expect(rebuilt.querySelector('#s1')?.textContent).toBe('hi');

    const excluded = dom2json.toJSON(div, undefined, new Set(['div']));
    expect(excluded).toBeNull();
  });
});
