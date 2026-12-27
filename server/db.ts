import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  DEFAULT_CERTIFICATE_FIELDS,
  ensureAllCertificateFields,
  formatFullName,
  deriveStationPrefix,
  formatQueueCode,
} from '../src/utils/officeLogic.ts';
import type {
  AccountType,
  AgencyRecord,
  AndroidAppRelease,
  AppNotification,
  CertificateTemplate,
  ChatMessage,
  CompanySettings,
  InternalRequest,
  InventoryItem,
  InventoryItemType,
  InventoryLog,
  PortalMedia,
  QueueStation,
  SecurityIncident,
  UserPublic,
  WalkInTransaction,
} from '../src/types.ts';
import { generateId, hashPassword } from './security.ts';
import { MongoStateModel } from './mongoModels.ts';

export interface StoredUser extends UserPublic {
  passwordHash: string;
  pushTokens: Array<{ token: string; platform: string; deviceName: string; registeredAt: string }>;
}

export interface DatabaseState {
  meta: {
    version: number;
    itSupportPasscodeHash: string | null;
    walkInSequence: number;
    requestSequence?: number;
    seededAt: string;
  };
  companySettings: CompanySettings;
  certificateTemplate: CertificateTemplate;
  accountTypes: AccountType[];
  users: StoredUser[];
  walkIns: WalkInTransaction[];
  queueStations: QueueStation[];
  portalMedia: PortalMedia[];
  inventoryTypes: InventoryItemType[];
  inventoryItems: InventoryItem[];
  inventoryLogs: InventoryLog[];
  chatMessages: ChatMessage[];
  notifications: AppNotification[];
  securityIncidents: SecurityIncident[];
  androidReleases: AndroidAppRelease[];
  internalRequests: InternalRequest[];
  agencies: AgencyRecord[];
  chatReadCursors?: Record<string, Record<string, string>>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

let activeState: DatabaseState | null = null;
let mongoConnected = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function createSeedState(): DatabaseState {
  const now = new Date();
  const iso = (offsetMinutes = 0) => new Date(now.getTime() + offsetMinutes * 60_000).toISOString();

  const superAdminType: AccountType = {
    id: 'type_super_admin',
    name: 'System Administrator',
    description: 'Full access and administrative rights across every office module and account management.',
    isSuperAdmin: true,
    permissions: {
      walkIn: { access: true, isAdmin: true },
      inventory: { access: true, isAdmin: true },
      queuing: { access: true, isAdmin: true },
      newsPortal: { access: true, isAdmin: true },
    },
    createdAt: iso(-1440),
  };

  const frontDeskType: AccountType = {
    id: 'type_front_desk',
    name: 'Front Desk Staff',
    description: 'Registers walk-in visitors, dispatches alerts, issues certificates, and calls station queues.',
    isSuperAdmin: false,
    permissions: {
      walkIn: { access: true, isAdmin: true },
      inventory: { access: true, isAdmin: false },
      queuing: { access: true, isAdmin: true },
      newsPortal: { access: false, isAdmin: false },
    },
    createdAt: iso(-1440),
  };

  const officerType: AccountType = {
    id: 'type_action_officer',
    name: 'Action Officer',
    description: 'Receives walk-in client assignments, handles transactions, and withdraws office supplies.',
    isSuperAdmin: false,
    permissions: {
      walkIn: { access: true, isAdmin: false },
      inventory: { access: true, isAdmin: false },
      queuing: { access: true, isAdmin: false },
      newsPortal: { access: false, isAdmin: false },
    },
    createdAt: iso(-1440),
  };

  const supplyAdminType: AccountType = {
    id: 'type_supply_admin',
    name: 'Supply Custodian',
    description: 'Encodes new supplies, restocks general stock, assigns inventory, and reviews stock audit logs.',
    isSuperAdmin: false,
    permissions: {
      walkIn: { access: false, isAdmin: false },
      inventory: { access: true, isAdmin: true },
      queuing: { access: false, isAdmin: false },
      newsPortal: { access: true, isAdmin: true },
    },
    createdAt: iso(-1440),
  };

  const users: StoredUser[] = [
    {
      id: 'usr_admin',
      firstName: 'System',
      middleName: '',
      lastName: 'Administrator',
      suffix: '',
      fullName: 'System Administrator',
      accountTypeIds: ['type_super_admin'],
      username: 'admin',
      passwordHash: hashPassword('admin'),
      email: 'admin@civicdesk.local',
      position: 'Head of Operations',
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: iso(-1440),
    },
    {
      id: 'usr_elena',
      firstName: 'Elena',
      middleName: 'R.',
      lastName: 'Santos',
      suffix: '',
      fullName: formatFullName({ firstName: 'Elena', middleName: 'R.', lastName: 'Santos' }),
      accountTypeIds: ['type_front_desk'],
      username: 'esantos',
      passwordHash: hashPassword('office123'),
      email: 'elena.santos@civicdesk.local',
      position: 'Lead Reception Officer',
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: iso(-1200),
    },
    {
      id: 'usr_marco',
      firstName: 'Marco',
      middleName: 'D.',
      lastName: 'Villanueva',
      suffix: 'Jr.',
      fullName: formatFullName({ firstName: 'Marco', middleName: 'D.', lastName: 'Villanueva', suffix: 'Jr.' }),
      accountTypeIds: ['type_action_officer'],
      username: 'mvillanueva',
      passwordHash: hashPassword('office123'),
      email: 'marco.villanueva@civicdesk.local',
      position: 'Records & Clearance Officer',
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: iso(-1100),
    },
    {
      id: 'usr_claire',
      firstName: 'Claire',
      middleName: 'M.',
      lastName: 'Bautista',
      suffix: '',
      fullName: formatFullName({ firstName: 'Claire', middleName: 'M.', lastName: 'Bautista' }),
      accountTypeIds: ['type_action_officer', 'type_supply_admin'],
      username: 'cbautista',
      passwordHash: hashPassword('office123'),
      email: 'claire.bautista@civicdesk.local',
      position: 'Cashier & Supply Custodian',
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: iso(-1000),
    },
    {
      id: 'usr_daniel',
      firstName: 'Daniel',
      middleName: 'T.',
      lastName: 'Mendoza',
      suffix: '',
      fullName: formatFullName({ firstName: 'Daniel', middleName: 'T.', lastName: 'Mendoza' }),
      accountTypeIds: ['type_action_officer'],
      username: 'dmendoza',
      passwordHash: hashPassword('office123'),
      email: 'daniel.mendoza@civicdesk.local',
      position: 'Division Director',
      isActive: true,
      isLocked: false,
      lockedReason: null,
      lockedAt: null,
      detectedClientTime: null,
      serverTimeAtLock: null,
      driftSeconds: null,
      pushTokens: [],
      createdAt: iso(-950),
    },
  ];

  const walkIns: WalkInTransaction[] = [
    {
      id: 'wk_1001',
      referenceCode: 'WK-2026-0001',
      firstName: 'Patricia',
      middleName: 'L.',
      lastName: 'Navarro',
      suffix: '',
      fullName: 'Patricia L. Navarro',
      agency: 'Regional Planning Office',
      entries: [
        {
          id: 'wke_1',
          purpose: 'Request certified true copy of service record',
          targetUserId: 'usr_marco',
          targetUserName: 'Marco D. Villanueva Jr.',
          status: 'completed',
          notifiedAt: iso(-115),
          acceptedAt: iso(-112),
          timeStart: iso(-110),
          timeEnd: iso(-94),
          durationSeconds: 960,
        },
        {
          id: 'wke_2',
          purpose: 'Settlement of certification fee',
          targetUserId: 'usr_claire',
          targetUserName: 'Claire M. Bautista',
          status: 'completed',
          notifiedAt: iso(-93),
          acceptedAt: iso(-91),
          timeStart: iso(-90),
          timeEnd: iso(-82),
          durationSeconds: 480,
        },
      ],
      overallStatus: 'completed',
      registeredByUserId: 'usr_elena',
      registeredByName: 'Elena R. Santos',
      source: 'front_desk',
      createdAt: iso(-118),
      updatedAt: iso(-82),
    },
    {
      id: 'wk_1002',
      referenceCode: 'WK-2026-0002',
      firstName: 'Rafael',
      middleName: '',
      lastName: 'Cruz',
      suffix: 'III',
      fullName: 'Rafael Cruz III',
      agency: 'Public Works District II',
      entries: [
        {
          id: 'wke_3',
          purpose: 'Submission of quarterly accomplishment report',
          targetUserId: 'usr_daniel',
          targetUserName: 'Daniel T. Mendoza',
          status: 'in_progress',
          notifiedAt: iso(-22),
          acceptedAt: iso(-18),
          timeStart: iso(-12),
          timeEnd: null,
          durationSeconds: null,
        },
      ],
      overallStatus: 'in_progress',
      registeredByUserId: 'usr_elena',
      registeredByName: 'Elena R. Santos',
      source: 'kiosk',
      createdAt: iso(-25),
      updatedAt: iso(-12),
    },
    {
      id: 'wk_1003',
      referenceCode: 'WK-2026-0003',
      firstName: 'Bianca',
      middleName: 'G.',
      lastName: 'Flores',
      suffix: '',
      fullName: 'Bianca G. Flores',
      agency: 'Municipal Health Unit',
      entries: [
        {
          id: 'wke_4',
          purpose: 'Voucher follow-up and disbursement inquiry',
          targetUserId: 'usr_claire',
          targetUserName: 'Claire M. Bautista',
          status: 'notified',
          notifiedAt: iso(-6),
          acceptedAt: null,
          timeStart: null,
          timeEnd: null,
          durationSeconds: null,
        },
      ],
      overallStatus: 'notified',
      registeredByUserId: 'usr_elena',
      registeredByName: 'Elena R. Santos',
      source: 'kiosk',
      createdAt: iso(-9),
      updatedAt: iso(-6),
    },
  ];

  const queueStations: QueueStation[] = [
    {
      id: 'stn_cashier',
      name: 'Cashier',
      prefix: deriveStationPrefix('Cashier'),
      description: 'Official receipts, fee assessments, and disbursement releases',
      assignedUserIds: ['usr_claire'],
      lastIssuedNumber: 4,
      currentNumber: 2,
      currentTicketCode: formatQueueCode('CA', 2),
      tickets: [
        { id: 'tkt_c1', code: 'CA1', number: 1, issuedAt: iso(-60), calledAt: iso(-55), completedAt: iso(-42), status: 'completed' },
        { id: 'tkt_c2', code: 'CA2', number: 2, issuedAt: iso(-48), calledAt: iso(-30), completedAt: null, status: 'serving' },
        { id: 'tkt_c3', code: 'CA3', number: 3, issuedAt: iso(-19), calledAt: null, completedAt: null, status: 'waiting' },
        { id: 'tkt_c4', code: 'CA4', number: 4, issuedAt: iso(-8), calledAt: null, completedAt: null, status: 'waiting' },
      ],
      updatedAt: iso(-8),
    },
    {
      id: 'stn_records',
      name: 'Records',
      prefix: deriveStationPrefix('Records'),
      description: 'Certified copies, document receiving, and outgoing releases',
      assignedUserIds: ['usr_marco'],
      lastIssuedNumber: 3,
      currentNumber: 1,
      currentTicketCode: formatQueueCode('RE', 1),
      tickets: [
        { id: 'tkt_r1', code: 'RE1', number: 1, issuedAt: iso(-45), calledAt: iso(-28), completedAt: null, status: 'serving' },
        { id: 'tkt_r2', code: 'RE2', number: 2, issuedAt: iso(-21), calledAt: null, completedAt: null, status: 'waiting' },
        { id: 'tkt_r3', code: 'RE3', number: 3, issuedAt: iso(-10), calledAt: null, completedAt: null, status: 'waiting' },
      ],
      updatedAt: iso(-10),
    },
    {
      id: 'stn_assist',
      name: 'Client Assistance',
      prefix: 'CL',
      description: 'General inquiries, priority desk routing, and certificates',
      assignedUserIds: ['usr_elena'],
      lastIssuedNumber: 2,
      currentNumber: 1,
      currentTicketCode: formatQueueCode('CL', 1),
      tickets: [
        { id: 'tkt_a1', code: 'CL1', number: 1, issuedAt: iso(-35), calledAt: iso(-15), completedAt: null, status: 'serving' },
        { id: 'tkt_a2', code: 'CL2', number: 2, issuedAt: iso(-5), calledAt: null, completedAt: null, status: 'waiting' },
      ],
      updatedAt: iso(-5),
    },
  ];

  const portalMedia: PortalMedia[] = [
    {
      id: 'med_1',
      title: 'Welcome to CivicDesk Operations Center',
      caption: 'Please check in at the Visitor Kiosk or scan a station QR code to receive your queue number.',
      type: 'image',
      url: '/src/assets/images/portal_banner_welcome_1798386244432.jpg',
      durationSeconds: 9,
      order: 1,
      active: true,
      uploadedByName: 'System Administrator',
      createdAt: iso(-400),
    },
    {
      id: 'med_2',
      title: 'Extended Service Hours & Atrium Advisory',
      caption: 'Portrait bulletin showcasing full-width blurred media backdrop when aspect ratio differs from screen width.',
      type: 'image',
      url: '/src/assets/images/portal_poster_schedule_1798386243224.jpg',
      durationSeconds: 9,
      order: 2,
      active: true,
      uploadedByName: 'Claire M. Bautista',
      createdAt: iso(-300),
    },
  ];

  const inventoryTypes: InventoryItemType[] = [
    { id: 'itype_paper', name: 'Paper & Printing', description: 'Bond paper, envelopes, and toner cartridges', createdAt: iso(-1200) },
    { id: 'itype_writing', name: 'Writing Instruments', description: 'Pens, markers, highlighters, and correction tools', createdAt: iso(-1200) },
    { id: 'itype_filing', name: 'Filing & Archiving', description: 'Folders, binders, clips, and archive boxes', createdAt: iso(-1200) },
    { id: 'itype_hygiene', name: 'Office Care & Sanitation', description: 'Alcohol, tissue, wipes, and cleaning supplies', createdAt: iso(-1200) },
  ];

  const inventoryItems: InventoryItem[] = [
    {
      id: 'inv_1',
      name: 'A4 Bond Paper (80gsm)',
      code: 'SUP-001',
      itemTypeId: 'itype_paper',
      itemTypeName: 'Paper & Printing',
      quantity: 28,
      unit: 'Ream',
      restockAmount: 15,
      criticalAmount: 5,
      stockScope: 'general',
      assignedUserId: null,
      assignedUserName: null,
      createdAt: iso(-900),
      updatedAt: iso(-150),
    },
    {
      id: 'inv_2',
      name: 'Laser Printer Toner (Black)',
      code: 'SUP-002',
      itemTypeId: 'itype_paper',
      itemTypeName: 'Paper & Printing',
      quantity: 4,
      unit: 'Cartridge',
      restockAmount: 6,
      criticalAmount: 2,
      stockScope: 'general',
      assignedUserId: null,
      assignedUserName: null,
      createdAt: iso(-880),
      updatedAt: iso(-100),
    },
    {
      id: 'inv_3',
      name: 'Ballpoint Pen (Black, 0.5mm)',
      code: 'SUP-003',
      itemTypeId: 'itype_writing',
      itemTypeName: 'Writing Instruments',
      quantity: 2,
      unit: 'Box',
      restockAmount: 8,
      criticalAmount: 3,
      stockScope: 'general',
      assignedUserId: null,
      assignedUserName: null,
      createdAt: iso(-850),
      updatedAt: iso(-45),
    },
    {
      id: 'inv_4',
      name: 'Expandable Legal Folder',
      code: 'SUP-004',
      itemTypeId: 'itype_filing',
      itemTypeName: 'Filing & Archiving',
      quantity: 42,
      unit: 'Piece',
      restockAmount: 20,
      criticalAmount: 8,
      stockScope: 'assigned',
      assignedUserId: 'usr_marco',
      assignedUserName: 'Marco D. Villanueva Jr.',
      createdAt: iso(-800),
      updatedAt: iso(-30),
    },
    {
      id: 'inv_5',
      name: 'Isopropyl Alcohol (70%, 500mL)',
      code: 'SUP-005',
      itemTypeId: 'itype_hygiene',
      itemTypeName: 'Office Care & Sanitation',
      quantity: 5,
      unit: 'Bottle',
      restockAmount: 6,
      criticalAmount: 2,
      stockScope: 'general',
      assignedUserId: null,
      assignedUserName: null,
      createdAt: iso(-700),
      updatedAt: iso(-20),
    },
  ];

  const inventoryLogs: InventoryLog[] = [
    {
      id: 'ilog_1',
      action: 'encode',
      itemId: 'inv_1',
      itemName: 'A4 Bond Paper (80gsm)',
      itemCode: 'SUP-001',
      quantityChange: 30,
      previousQuantity: 0,
      newQuantity: 30,
      unit: 'Ream',
      actorUserId: 'usr_claire',
      actorName: 'Claire M. Bautista',
      targetUserId: null,
      targetUserName: null,
      note: 'Initial quarterly delivery',
      serverTimestamp: iso(-900),
    },
    {
      id: 'ilog_2',
      action: 'takeout',
      itemId: 'inv_1',
      itemName: 'A4 Bond Paper (80gsm)',
      itemCode: 'SUP-001',
      quantityChange: -2,
      previousQuantity: 30,
      newQuantity: 28,
      unit: 'Ream',
      actorUserId: 'usr_elena',
      actorName: 'Elena R. Santos',
      targetUserId: null,
      targetUserName: null,
      note: 'Front desk certificate printing',
      serverTimestamp: iso(-150),
    },
    {
      id: 'ilog_3',
      action: 'assign',
      itemId: 'inv_4',
      itemName: 'Expandable Legal Folder',
      itemCode: 'SUP-004',
      quantityChange: 42,
      previousQuantity: 0,
      newQuantity: 42,
      unit: 'Piece',
      actorUserId: 'usr_claire',
      actorName: 'Claire M. Bautista',
      targetUserId: 'usr_marco',
      targetUserName: 'Marco D. Villanueva Jr.',
      note: 'Assigned to Records cabinet',
      serverTimestamp: iso(-30),
    },
  ];

  const chatMessages: ChatMessage[] = [
    {
      id: 'msg_1',
      channelId: 'general',
      senderId: 'usr_admin',
      senderName: 'System Administrator',
      senderPosition: 'Head of Operations',
      content: 'Good morning team. Queue stations CA, RE, and CL are live for today. Please update your status as walk-in clients arrive.',
      createdAt: iso(-120),
    },
    {
      id: 'msg_2',
      channelId: 'general',
      senderId: 'usr_elena',
      senderName: 'Elena R. Santos',
      senderPosition: 'Lead Reception Officer',
      content: 'Noted! Visitor kiosk is ready at Lobby Desk 1 and certificates of appearance template is updated.',
      createdAt: iso(-95),
    },
    {
      id: 'msg_3',
      channelId: 'general',
      senderId: 'usr_claire',
      senderName: 'Claire M. Bautista',
      senderPosition: 'Cashier & Supply Custodian',
      content: 'Reminder: Black ballpoint pens are critically low (2 boxes left). I will file a restock request this afternoon.',
      createdAt: iso(-40),
    },
  ];

  const notifications: AppNotification[] = [
    {
      id: 'ntf_1',
      userId: 'usr_claire',
      type: 'walkin',
      title: 'Client Waiting: Bianca G. Flores',
      body: 'Voucher follow-up and disbursement inquiry (Municipal Health Unit)',
      voicePhrase: 'Attention: a walk-in client is waiting for you at the front desk.',
      targetModule: 'walkIn',
      relatedId: 'wk_1003',
      read: false,
      createdAt: iso(-6),
    },
    {
      id: 'ntf_2',
      userId: 'usr_admin',
      type: 'inventory',
      title: 'Critical Stock Alert',
      body: 'Ballpoint Pen (Black, 0.5mm) is down to 2 Box (critical threshold: 3).',
      voicePhrase: null,
      targetModule: 'inventory',
      relatedId: 'inv_3',
      read: false,
      createdAt: iso(-45),
    },
  ];

  const companySettings: CompanySettings = {
    companyName: 'CivicDesk Operations Office',
    companyLogo: '/src/assets/images/office_emblem_logo_1798386252433.jpg',
    portalLogoUrl: '',
    kioskBackgroundUrl: '/src/assets/images/portal_banner_welcome_1798386244432.jpg',
    marqueeItems: [
      'Office hours are Monday to Friday, 8:00 AM to 5:00 PM with no noon break for priority services.',
      'Please prepare one valid government-issued ID before proceeding to the Records or Cashier station.',
      'Scan the QR code posted at your target station to receive your queue number directly on your phone.',
      'Walk-in Certificates of Appearance are issued at the Front Desk upon transaction completion.',
    ],
    slideDurationSeconds: 9,
    voicePhraseTemplate: 'Attention: a walk-in client is waiting for you at the front desk.',
    updatedAt: iso(-120),
  };

  const certificateTemplate: CertificateTemplate = {
    logoUrl: '/src/assets/images/office_emblem_logo_1798386252433.jpg',
    agencyHeaderLine1: 'Republic Civic Services',
    agencyHeaderLine2: 'CivicDesk Operations Office',
    title: 'CERTIFICATE OF APPEARANCE',
    subtitle: 'Official Visitor Verification Record',
    bodyText:
      'This certifies that the above-named client personally appeared at this office on the date and time indicated below for official business transaction purposes.',
    officialName: 'Daniel T. Mendoza',
    officialTitle: 'Division Director',
    signatoryUserId: 'usr_elena',
    signatoryName: 'Elena R. Santos',
    signatoryTitle: 'Lead Reception Officer',
    footerNote: 'System-verified with tamper-resistant server timestamps. Alterations invalidate this document.',
    fields: DEFAULT_CERTIFICATE_FIELDS.map((f) => ({ ...f })),
    updatedAt: iso(-120),
  };

  const internalRequests: InternalRequest[] = [
    {
      id: 'req_seed_1',
      referenceCode: 'REQ-2026-0001',
      title: 'Pull out 2025 Procurement Dossier (Folder #14)',
      description: 'Need the signed 2025 office equipment procurement dossier for the audit verification meeting this afternoon.',
      category: 'records',
      priority: 'urgent',
      status: 'open',
      requesterId: 'usr_admin',
      requesterName: 'System Administrator',
      requesterPosition: 'Head of Operations',
      targetUserId: 'usr_marco',
      targetUserName: 'Marco D. Villanueva Jr.',
      targetUserPosition: 'Action Officer',
      resolutionNote: '',
      createdAt: iso(-95),
      updatedAt: iso(-95),
      completedAt: null,
    },
    {
      id: 'req_seed_2',
      referenceCode: 'REQ-2026-0002',
      title: 'Troubleshoot Front Desk Thermal Receipt Printer',
      description: 'Printer on Desk 1 cuts off the bottom margin when printing walk-in reference slips. Please inspect driver or cable.',
      category: 'ict_support',
      priority: 'critical',
      status: 'in_progress',
      requesterId: 'usr_elena',
      requesterName: 'Elena R. Santos',
      requesterPosition: 'Lead Reception Officer',
      targetUserId: 'usr_admin',
      targetUserName: 'System Administrator',
      targetUserPosition: 'Head of Operations',
      resolutionNote: 'Checking USB connection and updated driver package.',
      createdAt: iso(-180),
      updatedAt: iso(-60),
      completedAt: null,
    },
    {
      id: 'req_seed_3',
      referenceCode: 'REQ-2026-0003',
      title: 'Prepare Certified Copies of Travel Order #88',
      description: 'Please prepare two certified true copies of Travel Order #88 for signature before 4 PM.',
      category: 'documents',
      priority: 'normal',
      status: 'completed',
      requesterId: 'usr_daniel',
      requesterName: 'Daniel T. Mendoza',
      requesterPosition: 'Division Director',
      targetUserId: 'usr_claire',
      targetUserName: 'Claire M. Bautista',
      targetUserPosition: 'Supply & Records Officer',
      resolutionNote: 'Two copies stamped, signed, and delivered to the Director tray.',
      createdAt: iso(-420),
      updatedAt: iso(-210),
      completedAt: iso(-210),
    },
  ];

  const agencies: AgencyRecord[] = [
    { id: 'ag_rpo', name: 'Regional Planning Office', acronym: 'RPO', description: 'Regional development planning and coordination office.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_dpwh2', name: 'Public Works District II', acronym: 'PWD-II', description: 'District engineering and public infrastructure unit.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_mhu', name: 'Municipal Health Unit', acronym: 'MHU', description: 'Primary municipal public health and sanitation services.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_csc', name: 'Civil Service Commission Regional Office', acronym: 'CSC-RO', description: 'Regional civil service administration and personnel office.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_deped', name: 'Department of Education', acronym: 'DepEd', description: 'Public school division and administrative services.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_pto', name: 'Provincial Treasury Office', acronym: 'PTO', description: 'Provincial revenue, collection, and disbursement office.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_cao', name: "City Assessor's Office", acronym: 'CAO', description: 'Real property appraisal and tax mapping office.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_lto', name: 'Land Transportation Office', acronym: 'LTO', description: 'Driver licensing and motor vehicle registration office.', createdAt: iso(-1440), updatedAt: iso(-1440) },
    { id: 'ag_dswd', name: 'Social Welfare & Development Office', acronym: 'SWDO', description: 'Community welfare programs and assistance services.', createdAt: iso(-1440), updatedAt: iso(-1440) },
  ];

  return {
    meta: {
      version: 1,
      itSupportPasscodeHash: null,
      walkInSequence: 3,
      requestSequence: 3,
      seededAt: iso(-1440),
    },
    companySettings,
    certificateTemplate,
    accountTypes: [superAdminType, frontDeskType, officerType, supplyAdminType],
    users,
    walkIns,
    queueStations,
    portalMedia,
    inventoryTypes,
    inventoryItems,
    inventoryLogs,
    chatMessages,
    notifications,
    securityIncidents: [],
    androidReleases: [],
    internalRequests,
    agencies,
    chatReadCursors: {},
  };
}

export async function initDatabase(): Promise<{ engine: 'mongodb' | 'local-json' }> {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const mongoUri = process.env.MONGODB_URI?.trim();
  if (mongoUri) {
    try {
      mongoose.set('bufferCommands', false);
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
      mongoConnected = true;
      const existing = await MongoStateModel.findOne({ key: 'primary' }).lean();
      if (existing && (existing as { payload?: DatabaseState }).payload) {
        activeState = (existing as { payload: DatabaseState }).payload;
      } else {
        activeState = createSeedState();
        await MongoStateModel.findOneAndUpdate(
          { key: 'primary' },
          { payload: activeState, updatedAt: new Date() },
          { upsert: true },
        );
      }
      return { engine: 'mongodb' };
    } catch (err) {
      console.warn('MongoDB connection unavailable; falling back to local persistent JSON store.', (err as Error).message);
      mongoConnected = false;
    }
  }

  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      activeState = JSON.parse(raw) as DatabaseState;
      return { engine: 'local-json' };
    } catch (err) {
      console.warn('Re-seeding unreadable local database file:', (err as Error).message);
    }
  }

  activeState = createSeedState();
  flushDatabaseSync();
  return { engine: 'local-json' };
}

function backfillLoadedState(state: DatabaseState): DatabaseState {
  if (!Array.isArray(state.agencies) || state.agencies.length === 0) {
    state.agencies = createSeedState().agencies;
  }
  if (state.certificateTemplate) {
    state.certificateTemplate.fields = ensureAllCertificateFields(state.certificateTemplate.fields);
  }
  if (!state.chatReadCursors || typeof state.chatReadCursors !== 'object') {
    state.chatReadCursors = {};
  }
  return state;
}

export function getDb(): DatabaseState {
  if (!activeState) {
    activeState = createSeedState();
  } else {
    activeState = backfillLoadedState(activeState);
  }
  return activeState;
}

export function isMongoActive(): boolean {
  return mongoConnected;
}

export function toPublicUser(user: StoredUser): UserPublic {
  const { passwordHash: _pw, pushTokens: _pt, ...pub } = user;
  return pub;
}

function flushDatabaseSync(): void {
  if (!activeState) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempPath = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(activeState, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
}

export function persistDb(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushDatabaseSync();
    if (mongoConnected && activeState) {
      MongoStateModel.findOneAndUpdate(
        { key: 'primary' },
        { payload: activeState, updatedAt: new Date() },
        { upsert: true },
      ).catch((err: Error) => {
        console.warn('MongoDB background sync warning:', err.message);
      });
    }
  }, 60);
}

export function nextWalkInRefCode(): string {
  const db = getDb();
  db.meta.walkInSequence = (db.meta.walkInSequence || 0) + 1;
  const year = new Date().getUTCFullYear();
  return `WK-${year}-${String(db.meta.walkInSequence).padStart(4, '0')}`;
}

export function addSecurityIncident(params: Omit<SecurityIncident, 'id' | 'createdAt' | 'serverTime'>): SecurityIncident {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const incident: SecurityIncident = {
    id: generateId('sec'),
    ...params,
    serverTime: nowIso,
    createdAt: nowIso,
  };
  db.securityIncidents.unshift(incident);
  if (db.securityIncidents.length > 500) {
    db.securityIncidents = db.securityIncidents.slice(0, 500);
  }
  return incident;
}
