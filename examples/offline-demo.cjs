'use strict';

// Entirely synthetic example; the injected fetch never contacts the network.
const { GdtPortalClient, buildPurchaseSearch, mapGdtHeader } = require('../dist/index.js');

const fakeFetch = async (input) => {
  const pathname = new URL(input).pathname;
  if (pathname.endsWith('/captcha')) {
    return Response.json({ key: 'fake-captcha-key', content: '<svg width="10" height="10"><path d="M0 0 L1 1"/></svg>' });
  }
  if (pathname.endsWith('/authenticate')) return Response.json({ token: 'fake-session-token' });
  if (pathname.endsWith('/invoices/purchase')) {
    return Response.json({ datas: [{ nbmst: '0000000000', nbten: 'CÔNG TY MẪU', khhdon: 'C26TXX', shdon: '0000001', khmshdon: '1', tdlap: '2026-01-01', tgtcthue: 100, tgtthue: 10, tgtttbso: 110 }], total: 1, state: null });
  }
  throw new Error('Unexpected mock request');
};

async function main() {
  const client = new GdtPortalClient(fakeFetch, 0, 0);
  const challenge = await client.startCaptcha();
  const session = await client.login({ username: 'fake-user', password: 'fake-password', captcha: 'TEST', key: challenge.key, cookies: challenge.cookies });
  const page = await client.queryPage(session, { branch: 'query', search: buildPurchaseSearch('2026-01-01', '2026-01-31', '5') });
  const invoices = page.datas.map(mapGdtHeader);
  console.log(JSON.stringify({ mode: 'offline-synthetic', invoiceCount: invoices.length, hasNextPage: Boolean(page.state) }));
}

main().catch(() => { console.error('Offline demo failed.'); process.exitCode = 1; });
