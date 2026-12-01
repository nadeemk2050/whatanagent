import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCTS } from '../hdpe-pages/content.mjs';
import { renderPage } from '../hdpe-pages/render.mjs';

test('grade pages do not assert unverified stock or manufacturer details', () => {
  for (const product of PRODUCTS) {
    const page = renderPage(product);
    const schema = page.schema.find((item) => item['@type'] === 'Product');
    assert.ok(schema, product.slug);
    assert.equal('offers' in schema, false, product.slug);
    assert.equal('manufacturer' in schema, false, product.slug);
    assert.equal('brand' in schema, false, product.slug);
  }
});

test('grade pages qualify specifications and avoid shared shipping promises', () => {
  for (const product of PRODUCTS) {
    const { html } = renderPage(product);
    assert.match(html, /Figures are illustrative/);
    assert.doesNotMatch(html, /Material is collected across Muscat/);
    assert.doesNotMatch(html, /Samples and pre-shipment photographs are available/);
  }
});
