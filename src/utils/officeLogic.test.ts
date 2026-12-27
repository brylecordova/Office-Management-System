import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDmChannelId,
  classifyStockStatus,
  computeEffectivePermissions,
  computeOverallWalkInStatus,
  DEFAULT_CERTIFICATE_FIELDS,
  deriveStationPrefix,
  ensureAllCertificateFields,
  evaluateClockDrift,
  formatDurationSeconds,
  formatFullName,
  formatQueueCode,
  formatQueueSpeechPhrase,
  formatRequestRefCode,
  getRequestCategoryLabel,
  paginateSlice,
} from './officeLogic.ts';
import type { AccountType, WalkInPurposeEntry } from '../types.ts';

test('formatFullName combines optional middle name and suffix cleanly', () => {
  assert.equal(
    formatFullName({ firstName: 'Elena', middleName: 'R.', lastName: 'Santos', suffix: 'PhD' }),
    'Elena R. Santos PhD',
  );
  assert.equal(formatFullName({ firstName: 'Mark', lastName: 'Reyes' }), 'Mark Reyes');
});

test('deriveStationPrefix and formatQueueCode honor default and overridden 2-letter prefixes', () => {
  assert.equal(deriveStationPrefix('Cashier'), 'CA');
  assert.equal(deriveStationPrefix('Cashier', 'mn'), 'MN');
  assert.equal(formatQueueCode('CA', 1), 'CA1');
  assert.equal(formatQueueCode('CA', 10), 'CA10');
  assert.equal(formatQueueCode('MN', 7), 'MN7');
  assert.equal(
    formatQueueSpeechPhrase('CA12', 'Cashier'),
    'Now serving number C A 12. Please proceed to Cashier.',
  );
});

test('classifyStockStatus flags critical red, restock orange, and normal green accurately', () => {
  assert.equal(classifyStockStatus(2, 10, 5), 'critical');
  assert.equal(classifyStockStatus(5, 10, 5), 'critical');
  assert.equal(classifyStockStatus(6, 10, 5), 'restock');
  assert.equal(classifyStockStatus(10, 10, 5), 'restock');
  assert.equal(classifyStockStatus(11, 10, 5), 'normal');
});

test('computeEffectivePermissions merges multiple account types and preserves module admin', () => {
  const types: AccountType[] = [
    {
      id: 't1',
      name: 'Front Desk',
      description: '',
      isSuperAdmin: false,
      permissions: {
        walkIn: { access: true, isAdmin: false },
        inventory: { access: false, isAdmin: false },
        queuing: { access: true, isAdmin: false },
        newsPortal: { access: false, isAdmin: false },
      },
      createdAt: '',
    },
    {
      id: 't2',
      name: 'Supply Custodian',
      description: '',
      isSuperAdmin: false,
      permissions: {
        walkIn: { access: false, isAdmin: false },
        inventory: { access: true, isAdmin: true },
        queuing: { access: false, isAdmin: false },
        newsPortal: { access: false, isAdmin: false },
      },
      createdAt: '',
    },
  ];
  const effective = computeEffectivePermissions(['t1', 't2'], types);
  assert.equal(effective.isSuperAdmin, false);
  assert.equal(effective.modules.walkIn.access, true);
  assert.equal(effective.modules.walkIn.isAdmin, false);
  assert.equal(effective.modules.inventory.access, true);
  assert.equal(effective.modules.inventory.isAdmin, true);
  assert.equal(effective.modules.newsPortal.access, false);
});

test('evaluateClockDrift detects forward and backward clock manipulation beyond threshold', () => {
  const serverNow = Date.parse('2026-12-27T12:00:00.000Z');
  assert.equal(evaluateClockDrift('2026-12-27T12:02:00.000Z', serverNow, 300).tampered, false);
  assert.equal(evaluateClockDrift('2026-12-27T12:09:00.000Z', serverNow, 300).tampered, true);
  assert.equal(evaluateClockDrift('2026-12-27T11:45:00.000Z', serverNow, 300).tampered, true);
  assert.equal(evaluateClockDrift(null, serverNow, 300).tampered, false);
});

test('formatDurationSeconds and computeOverallWalkInStatus format accurately', () => {
  assert.equal(formatDurationSeconds(65), '01:05');
  assert.equal(formatDurationSeconds(3723), '01:02:03');
  const entries: WalkInPurposeEntry[] = [
    {
      id: '1',
      purpose: 'Clearance',
      targetUserId: 'u1',
      targetUserName: 'A',
      status: 'completed',
      notifiedAt: null,
      acceptedAt: null,
      timeStart: null,
      timeEnd: null,
      durationSeconds: 120,
    },
    {
      id: '2',
      purpose: 'Signature',
      targetUserId: 'u2',
      targetUserName: 'B',
      status: 'in_progress',
      notifiedAt: null,
      acceptedAt: null,
      timeStart: null,
      timeEnd: null,
      durationSeconds: null,
    },
  ];
  assert.equal(computeOverallWalkInStatus(entries), 'in_progress');
});

test('buildDmChannelId is symmetric and paginateSlice bounds page safely', () => {
  assert.equal(buildDmChannelId('u2', 'u1'), buildDmChannelId('u1', 'u2'));
  const slice = paginateSlice([1, 2, 3, 4, 5], 2, 2);
  assert.deepEqual(slice.items, [3, 4]);
  assert.equal(slice.totalPages, 3);
  assert.equal(paginateSlice([1, 2, 3], 99, 2).page, 2);
});

test('formatRequestRefCode and getRequestCategoryLabel format internal requests cleanly', () => {
  assert.equal(formatRequestRefCode(1, 2026), 'REQ-2026-0001');
  assert.equal(formatRequestRefCode(42, 2026), 'REQ-2026-0042');
  assert.equal(getRequestCategoryLabel('ict_support'), 'ICT Equipment Repair');
  assert.equal(getRequestCategoryLabel('records'), 'Records Pull-Out');
  assert.equal(getRequestCategoryLabel('documents'), 'Documents & Copies');
});

test('ensureAllCertificateFields fills missing elements while preserving custom positions', () => {
  const partial = [
    { id: 'clientName', label: 'Client Name', xPercent: 42, yPercent: 48, fontSize: 22, visible: true, bold: true, align: 'left' as const },
    { id: 'logo', label: 'Office Logo', xPercent: 18, yPercent: 16, fontSize: 16, visible: false, bold: false, align: 'center' as const },
  ];
  const merged = ensureAllCertificateFields(partial);
  assert.equal(merged.length, DEFAULT_CERTIFICATE_FIELDS.length);
  assert.equal(merged.length, 14);
  const client = merged.find((f) => f.id === 'clientName');
  const logo = merged.find((f) => f.id === 'logo');
  const footer = merged.find((f) => f.id === 'footerNote');
  assert.equal(client?.xPercent, 42);
  assert.equal(client?.yPercent, 48);
  assert.equal(logo?.visible, false);
  assert.ok(footer && footer.visible && footer.yPercent > 85);
});

