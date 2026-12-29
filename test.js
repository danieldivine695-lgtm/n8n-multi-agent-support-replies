// Runs the Code steps and key expressions inside workflow.json on sample data with mocked API answers. Run: npm test
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DateTime } = require('luxon');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const load = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'workflow.json'), 'utf8'));
const $now = DateTime.fromISO('2026-12-23T12:00:00', { zone: 'Africa/Lagos' }); // 05:00 Wednesday in Chicago
const answer = (data, stop = 'end_turn') => ({ json: { type: 'message', stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }] } });
const apiError = { json: { error: { message: 'overloaded' } } };

function checkWiring(wf) {
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, wf.name + ': duplicate node names');
  for (const [from, c] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), wf.name + ': unknown source ' + from);
    c.main.flat().forEach((t) => assert.ok(names.has(t.node), wf.name + ': unknown target ' + t.node));
  }
  wf.nodes.filter((n) => n.type.endsWith('.code')).forEach((n) => new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode));
  const ids = new Set(wf.nodes.map((n) => n.id));
  assert.equal(ids.size, wf.nodes.length, wf.name + ': duplicate node ids');
  wf.nodes.filter((n) => n.type.endsWith('.httpRequest') && n.parameters.authentication).forEach((n) => assert.ok(n.credentials, n.name + ' has no credential'));
}

async function run(wf, name, input, ctx, pairs = {}) {
  const n = wf.nodes.find((x) => x.name === name);
  assert.ok(n, 'no node ' + name);
  const fn = new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode);
  const self = { helpers: { getBinaryDataBuffer: async (i, key) => Buffer.from(input[i].binary[key].data, 'base64') } };
  const accessor = (i) => (node) => {
    const out = ctx[node];
    const pick = (k) => (pairs[node] ? pairs[node][k] : (out || [])[k]);
    return { all: () => out || [], first: () => (out || [])[0], isExecuted: !!out, item: pick(i), itemMatching: pick };
  };
  const $input = { all: () => input, first: () => input[0] };
  let out;
  if (n.parameters.mode === 'runOnceForEachItem') {
    out = [];
    for (let i = 0; i < input.length; i++) out.push(await fn.call(self, accessor(i), $input, input[i].json, $now));
  } else {
    out = await fn.call(self, accessor(0), $input, undefined, $now);
  }
  ctx[name] = out;
  return out;
}

function expr(wf, name, key, item, ctx, i = 0) {
  const n = wf.nodes.find((x) => x.name === name);
  const raw = key.split('.').reduce((o, k) => o[k], n.parameters);
  assert.ok(raw.startsWith('='), name + '.' + key + ' is not an expression');
  const $ = (node) => ({ first: () => ctx[node][0], all: () => ctx[node], item: ctx[node][i] });
  return raw.slice(1).replace(/\{\{([\s\S]+?)\}\}/g, (_, js) => {
    const v = new Function('$', '$json', '$now', 'return (' + js + ');')($, item.json, $now);
    return typeof v === 'string' ? v : JSON.stringify(v);
  });
}

let passed = 0;
const test = async (title, fn) => { await fn(); passed++; console.log('ok  ' + title); };

(async () => {
  const wf = load();
  checkWiring(wf);
  const ctx = {};
  const triage = (o) => Object.assign({ intent: 'order_status', order_number: null, customer_email: null, customer_name: null, products: [], sentiment: 'neutral',
    wants_human: false, legal_or_safety: false, summary: 'x' }, o);
  await test('support: emails are triaged and lookups planned', async () => {
    await run(wf, 'Settings', [], ctx);
    const samples = await run(wf, 'Sample emails', [], ctx);
    const reqs = await run(wf, 'Read email', samples, ctx);
    assert.equal(reqs.length, 3);
    assert.match(reqs[0].json.request.messages[0].content[0].text, /order #1042/);
    const plans = await run(wf, 'Plan lookups', [
      answer(triage({ order_number: '#1042', customer_name: 'Priya Shah', products: ['linen duvet set'] })),
      answer(triage({ intent: 'return_or_refund', sentiment: 'angry', wants_human: true, products: ['lamp'] })),
      answer(triage({ intent: 'product_question', products: ['oak side table'] }))], ctx);
    assert.equal(plans[0].json.woo_query, 'include=1042');
    assert.equal(plans[2].json.woo_query, 'search=ana.lima%40mail.example&per_page=5');
    assert.equal(expr(wf, 'WooCommerce: orders', 'url', plans[0], ctx), 'https://shop.example.com/wp-json/wc/v3/orders?include=1042');
    assert.equal(expr(wf, 'Stripe: find customer', 'queryParameters.parameters.0.value', plans[0], ctx), "email:'priya.shah@mail.example'");
    assert.match(expr(wf, 'HubSpot: find contact', 'jsonBody', plans[0], ctx), /"value":"priya.shah@mail.example"/);
  });
  await test('support: reply agent gets facts from WooCommerce, Stripe, HubSpot, knowledge base, examples and rules', async () => {
    ctx['Knowledge base'] = [{ json: { topic: 'Shipping times', keywords: 'tracking, delivery, shipping', answer: 'UK orders ship in 1 to 2 working days with DPD; tracking can pause for up to 3 days at the hub.' } },
      { json: { topic: 'Outdoor use', keywords: 'outside, porch, garden', answer: 'Indoor furniture only; outdoor use voids the warranty.' } }];
    ctx['Approved replies'] = [{ json: { intent: 'order_status', customer_message: 'my tracking has not moved', reply: 'Hi Jo, thanks for flagging this...' } }];
    ctx['Support rules'] = [{ json: { rule: 'Offer a replacement before a refund for items damaged in transit.' } }, { json: {} }];
    const woo = [{ json: { body: [{ id: 1042, number: '1042', status: 'processing', date_created: '2026-12-16T10:00:00', total: '189.00', currency: 'GBP',
      billing: { email: 'priya.shah@mail.example' }, line_items: [{ name: 'Linen duvet set', quantity: 1 }], shipping_lines: [{ method_title: 'DPD next day' }],
      meta_data: [{ key: '_tracking_number', value: 'DPD123456' }] }] } }, { json: { error: { message: 'timeout' } } }, { json: { body: [] } }];
    const charges = [{ json: { data: [{ created: 1766000000, amount: 18900, currency: 'gbp', status: 'succeeded', refunded: false, amount_refunded: 0, description: 'Order 1042' }] } },
      { json: { error: { message: 'No such customer' } } }, { json: { data: [] } }];
    const hubspot = [{ json: { results: [{ properties: { firstname: 'Priya', lastname: 'Shah', lifecyclestage: 'customer', createdate: '2025-03-02T00:00:00Z' } }] } },
      { json: { results: [] } }, { json: { results: [] } }];
    ctx['WooCommerce: orders'] = woo;
    ctx['Stripe: recent charges'] = charges;
    const ok = ctx['Plan lookups'];
    const reqs = await run(wf, 'Reply request', hubspot, ctx, { 'Plan lookups': ok, 'WooCommerce: orders': woo, 'Stripe: recent charges': charges });
    const r0 = reqs[0].json;
    assert.equal(r0.facts.orders[0].tracking, 'DPD123456');
    assert.equal(r0.facts.payments[0].amount, '189.00 GBP');
    assert.equal(r0.facts.customer.name, 'Priya Shah');
    assert.equal(r0.knowledge[0].topic, 'Shipping times');
    assert.deepEqual(r0.rules, ['Offer a replacement before a refund for items damaged in transit.']);
    assert.match(r0.request.messages[0].content[0].text, /Hi Jo, thanks for flagging/);
    assert.equal(reqs[1].json.facts.orders.length, 0, 'failed lookups give no facts, not errors');
    assert.equal(reqs[2].json.knowledge[0].topic, 'Outdoor use');
  });
  await test('support: checker passes, fixes or escalates; failures always reach a person', async () => {
    const writer = (reply, extra) => answer(Object.assign({ reply, facts_used: ['Order 1042 is processing'], promises: [], needs_human: false, human_reason: null }, extra));
    const checks = await run(wf, 'Check request', [
      writer('Hi Priya,\n\nYour order 1042 shipped with DPD (tracking DPD123456)...\n\nSam, Vela Home Support'),
      writer('Hi Tom, I am sorry...', { needs_human: true, human_reason: 'Customer asked for a manager and threatened a chargeback' }),
      apiError], ctx, { 'Reply request': ctx['Reply request'], 'Plan lookups': ctx['Plan lookups'] });
    assert.equal(checks[2].json.request, null);
    assert.match(checks[0].json.request.messages[0].content[0].text, /DPD123456/);
    const verdict = (v, extra) => answer(Object.assign({ verdict: v, unsupported_claims: [], policy_problems: [], tone_problems: [], corrected_reply: null }, extra));
    const decided = await run(wf, 'Decide', [verdict('fix', { tone_problems: ['Too formal'], corrected_reply: 'Hi Priya,\n\nGood news...\n\nSam, Vela Home Support' }), verdict('pass'), checks[2]],
      ctx, { 'Plan lookups': ctx['Plan lookups'], 'Check request': checks });
    assert.deepEqual(decided.map((d) => d.json.route), ['draft', 'escalate', 'escalate']);
    assert.match(decided[0].json.body, /Good news/);
    assert.equal(decided[0].json.subject, 'Re: Where is my order #1042?');
    assert.equal(expr(wf, 'Gmail: draft reply in thread', 'options.threadId', decided[0], ctx), 'thread-sample-1');
    assert.match(decided[1].json.alert.body, /manager/);
    assert.match(decided[2].json.reasons.join(), /Reply agent failed/);
    const log = await run(wf, 'Log row', decided, ctx);
    assert.equal(log[0].json.learned, 'no');
    assert.equal(log[1].json.draft_text, '');
    Object.values(log[0].json).forEach((v) => assert.equal(typeof v, 'string'));
    const tf = await run(wf, 'Triage failed', [{ json: { ok: false, problem: 'Claude API error: overloaded', email: ctx['Read email'][0].json.email } }], ctx);
    assert.equal(tf[0].json.route, 'escalate');
    assert.match(tf[0].json.reasons[0], /^Triage agent failed/);
  });
  await test('support: sent drafts become approved examples, with edits detected', async () => {
    const enc = (t) => Buffer.from(t).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    const row = { id: 7, email_id: 'sample-1', intent: 'order_status', customer_message: 'tracking has not moved', draft_text: 'Hi Priya,\n\nGood news...', logged_at: '2026-12-23T10:00:00.000Z' };
    const thread = { messages: [
      { labelIds: ['INBOX'], internalDate: String(Date.parse('2026-12-23T09:00:00Z')), payload: { mimeType: 'text/plain', body: { data: enc('Where is my order?') } } },
      { labelIds: ['SENT'], internalDate: String(Date.parse('2026-12-23T11:00:00Z')), payload: { mimeType: 'multipart/alternative', parts: [
        { mimeType: 'text/plain', body: { data: enc('Hi Priya,\n\nGood news, it is moving again.\n\nOn Tue, 23 Dec 2026 Priya wrote:\n> Where is my order?') } }] } }] };
    const found = await run(wf, 'Find sent reply', [{ json: thread }], ctx, { 'Drafted emails': [{ json: row }] });
    assert.equal(found[0].json.found, true);
    assert.equal(found[0].json.reply, 'Hi Priya,\n\nGood news, it is moving again.');
    assert.equal(found[0].json.edited, 'yes');
    const ex = await run(wf, 'Approved example', found, ctx, { 'Drafted emails': [{ json: row }] });
    assert.equal(ex[0].json.intent, 'order_status');
    assert.equal(expr(wf, 'Mark as learned', 'filters.conditions.0.keyValue', { json: {} }, { 'Drafted emails': [{ json: row }] }), 'sample-1');
    const notYet = await run(wf, 'Find sent reply', [{ json: { messages: [thread.messages[0]] } }], ctx, { 'Drafted emails': [{ json: row }] });
    assert.equal(notYet[0].json.found, false);
  });
  await test('support: the correction form becomes a checked rule', async () => {
    ctx['Support rules'] = [{ json: { rule: 'Never offer refunds over 100 GBP without the support lead.' } }];
    const reqs = await run(wf, 'Rule request', [{ json: { Correction: 'Stop offering refunds on sale items, offer store credit', 'Your name': 'Mia', 'Example email or reply': '' } }], ctx);
    assert.match(reqs[0].json.request.messages[0].content[0].text, /1\. Never offer refunds over 100 GBP/);
    const added = await run(wf, 'Rule result', [answer({ action: 'add', rule: 'Offer store credit, not refunds, for items bought on sale.', conflicts: [], reason: 'Clear policy' })],
      ctx, { 'Rule request': reqs });
    assert.equal(added[0].json.status, 'active');
    const conflict = await run(wf, 'Rule result', [answer({ action: 'add', rule: 'Refund sale items in full.', conflicts: [{ existing_rule: 'Never offer refunds over 100 GBP without the support lead.', why: 'Large refunds' }], reason: 'x' })],
      ctx, { 'Rule request': reqs });
    assert.equal(conflict[0].json.status, 'needs_review');
    assert.match(expr(wf, 'Gmail: rule update', 'subject', added[0], ctx), /^Support rule active: Offer store credit/);
  });

  await test('the workflow file is wired correctly, switched off and holds no saved credential', () => {
    const wf = require('./workflow.json');
    const names = new Set(wf.nodes.map((n) => n.name));
    assert.equal(names.size, wf.nodes.length, 'step names are unique');
    assert.equal(wf.active, false);
    for (const [from, outputs] of Object.entries(wf.connections)) {
      assert.ok(names.has(from), 'unknown step ' + from);
      for (const target of outputs.main.flat()) assert.ok(names.has(target.node), 'unknown step ' + target.node);
    }
    for (const n of wf.nodes) for (const c of Object.values(n.credentials || {})) assert.equal(c.id, null, n.name + ' carries a saved credential');
  });

  console.log('\n' + passed + ' tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
