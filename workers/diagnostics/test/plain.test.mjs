import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { errorReportSchema } from '../src/schemas/ingest.ts';
import { ENVIRONMENT_CATEGORIES, classifyReport } from '../src/services/ruleEngine.ts';
import { FAULT_LABELS, greekNumber, isOwnProblem, plainIssue, times, users } from '../src/services/plain.ts';

function report(overrides = {}) {
  return errorReportSchema.parse({ schema_version: 1, consent: 'diagnostics-v1', report_id: '12345678-1234-4234-8234-000000000001', install_id: 'a'.repeat(64),
    occurred_at: '2026-12-23T12:00:00.000Z', version: '4.1.7', browser: 'firefox', browser_version: '162', os: 'windows', download_mode: 'manual', destination: 'browser',
    severity: 'error', error_category: 'request_failed', error_code: 'request_failed', failure_stage: 'request_failed', error_message: 'Something', ...overrides });
}
const codes = (code, cause = code) => ({ error_category: code, error_code: cause, failure_stage: code });
function read(overrides) {
  const value = report(overrides);
  return plainIssue({ ...value, ...classifyReport(value) });
}

test('every stored fault says in plain Greek what happened, who is at fault and what to do', () => {
  // The faults production has seen, as the extension sends them.
  for (const [input, title, fault] of [
    [codes('no_nmm_link'), 'Το Nexus δεν έδωσε link για Vortex', 'check'],
    [codes('no_download_url'), 'Το Nexus δεν έδωσε link για κατέβασμα', 'check'],
    [codes('queue_item_failed', 'no_download_url'), 'Το Nexus δεν έδωσε link για κατέβασμα', 'check'],
    [{ ...codes('background_error'), error_message: 'unknown-settings-key:[redacted]', severity: 'fatal' }, 'Σφάλμα μέσα στο extension', 'extension'],
    [codes('unhandled_rejection'), 'Σφάλμα μέσα στο extension', 'extension'],
    [codes('queue_item_failed', 'CRASH'), 'Ο browser σταμάτησε το κατέβασμα', 'other'],
    [codes('queue_item_failed', 'NETWORK_FAILED'), 'Κόπηκε το ίντερνετ στο κατέβασμα', 'other'],
    [codes('queue_item_failed', 'FILE_VIRUS_INFECTED'), 'Το antivirus έσβησε το αρχείο', 'other'],
    [{ ...codes('server_error'), http_status: 525 }, 'Πρόβλημα στο Nexus', 'other'],
    [codes('timeout'), 'Το Nexus άργησε να απαντήσει', 'other'],
    [{ error_category: 'DOM_SELECTOR_MISSING', error_code: 'nexus_page_changed', failure_stage: 'DOM_SELECTOR_MISSING' }, 'Η σελίδα του Nexus φαίνεται αλλιώς', 'check'],
    [codes('something_new'), 'Άγνωστο σφάλμα', 'check']
  ]) {
    const plain = read(input);
    assert.deepEqual([plain.title, plain.fault], [title, fault], JSON.stringify(input));
    assert.equal(plain.fault_label, FAULT_LABELS[fault]);
    assert.ok(plain.what && plain.todo);
  }
});

test('the cause decides who is at fault, not the code: a failed request during an outage needs nothing done', () => {
  const outage = read({ ...codes('queue_item_failed', 'page_request_failed'), error_message: 'page_request_failed | HTTP 500 | file [id]' });
  assert.deepEqual([outage.title, outage.fault], ['Πρόβλημα στο Nexus', 'other']);
  assert.match(outage.todo, /Τίποτα/);
  // The background part failing because the connection dropped is not a bug in it.
  const dropped = read({ ...codes('background_error'), error_message: 'Failed to fetch' });
  assert.deepEqual([dropped.title, dropped.fault], ['Δεν βρέθηκε σύνδεση με το Nexus', 'other']);
});

test('several users at once missing the same thing reads as Nexus having changed', () => {
  const value = { ...report(codes('nexus_page_changed')), category: 'UPSTREAM_BREAKING_CHANGE', fault_origin: 'upstream_site' };
  assert.equal(plainIssue(value).title, 'Μάλλον άλλαξε η σελίδα του Nexus');
  assert.equal(plainIssue(value).fault, 'check');
});

test('a code never reaches an inherited property, and case does not matter', () => {
  for (const code of ['constructor', '__proto__', 'toString']) {
    assert.equal(plainIssue({ error_code: code, error_category: code, category: code, fault_origin: 'unknown' }).title, 'Άγνωστο σφάλμα');
  }
  assert.equal(read(codes('NO_NMM_LINK')).title, 'Το Nexus δεν έδωσε link για Vortex');
  assert.equal(read(codes('x', 'crash')).title, 'Ο browser σταμάτησε το κατέβασμα');
});

test('the texts stay simple: Greek, no codes, and nothing to do for what a release cannot fix', async () => {
  const source = await readFile(new URL('../src/services/plain.ts', import.meta.url), 'utf8');
  assert.ok(ENVIRONMENT_CATEGORIES.every((category) => !isOwnProblem(category)));
  for (const category of ENVIRONMENT_CATEGORIES) {
    const plain = plainIssue({ error_code: 'x', error_category: 'x', category, fault_origin: 'client_env' });
    assert.notEqual(plain.title, 'Άγνωστο σφάλμα', `${category} has its own text`);
    assert.match(plain.todo, /^Τίποτα/, category);
  }
  const titles = [...source.matchAll(/^ {2}\w+: \['([^']+)', '([^']+)'/gm)];
  assert.ok(titles.length > 35);
  for (const [, title, what] of titles) {
    assert.ok(title.length <= 48, `${title} fits one line of a notification`);
    assert.doesNotMatch(title + what, /[a-z]_[a-z]|HTTP|DOM|API|null|undefined/, title);
  }
});

test('numbers and counts read as Greek', () => {
  assert.equal(greekNumber(1234567), '1.234.567');
  assert.equal(greekNumber(999), '999');
  assert.equal(times(1), '1 φορά'); assert.equal(times(14), '14 φορές');
  assert.equal(users(1), '1 χρήστης'); assert.equal(users(1500), '1.500 χρήστες');
});
