import assert from 'node:assert/strict';
import { isBankFxPrincipalInvoice } from '../src/gdt-portal.mapping';

// Regression for removing inherited fixed taxpayer identifiers from the SDK.
assert.equal(isBankFxPrincipalInvoice({ sellerTax: '0000000000', sellerName: 'CÔNG TY MẪU', vat: 0, total: 30_000_000 }), false);
assert.equal(isBankFxPrincipalInvoice({ sellerTax: '0000000000', sellerName: 'NGÂN HÀNG MẪU', vat: 0, total: 30_000_000, ltsuat: 'KCT' }), true);
assert.equal(isBankFxPrincipalInvoice({ series: 'K26TGA', vat: 0, total: 30_000_000 }), true);
assert.equal(isBankFxPrincipalInvoice({ sellerName: 'NGÂN HÀNG MẪU', vat: 10000, total: 110000 }), false);
console.log('ok - anonymized bank recognition preserves name and series rules without a taxpayer list');

const nodeNet = require('node:net') as typeof import('node:net');
assert.throws(() => nodeNet.connect(443, 'example.invalid'), /NETWORK_DISABLED_IN_OFFLINE_TESTS/);
assert.throws(() => globalThis.fetch('https://example.invalid'), /NETWORK_DISABLED_IN_OFFLINE_TESTS/);
console.log('ok - offline test harness blocks live network access');
