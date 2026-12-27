export type ModuleKey = 'walkIn' | 'inventory' | 'queuing' | 'newsPortal';

export interface ModulePermission {
  access: boolean;
  isAdmin: boolean;
}

export interface AccountType {
  id: string;
  name: string;
  description: string;
  isSuperAdmin: boolean;
  permissions: Record<ModuleKey, ModulePermission>;
  createdAt: string;
}

export interface UserPublic {
  id: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  fullName: string;
  accountTypeIds: string[];
  username: string;
  email: string;
  position: string;
  isActive: boolean;
  isLocked: boolean;
  lockedReason: string | null;
  lockedAt: string | null;
  detectedClientTime: string | null;
  serverTimeAtLock: string | null;
  driftSeconds: number | null;
  avatarUrl?: string | null;
  createdAt: string;
}

export interface EffectivePermissions {
  isSuperAdmin: boolean;
  modules: Record<ModuleKey, ModulePermission>;
}

export type WalkInStepStatus = 'pending' | 'notified' | 'accepted' | 'in_progress' | 'completed';

export interface WalkInPurposeEntry {
  id: string;
  purpose: string;
  targetUserId: string;
  targetUserName: string;
  status: WalkInStepStatus;
  notifiedAt: string | null;
  acceptedAt: string | null;
  timeStart: string | null;
  timeEnd: string | null;
  durationSeconds: number | null;
}

export interface WalkInTransaction {
  id: string;
  referenceCode: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  fullName: string;
  agency: string;
  entries: WalkInPurposeEntry[];
  overallStatus: WalkInStepStatus;
  registeredByUserId: string | null;
  registeredByName: string;
  source: 'front_desk' | 'kiosk';
  createdAt: string;
  updatedAt: string;
}

export interface CertificateFieldPlacement {
  id: string;
  label: string;
  xPercent: number;
  yPercent: number;
  fontSize: number;
  visible: boolean;
  bold: boolean;
  align: 'left' | 'center' | 'right';
}

export interface CertificateTemplate {
  logoUrl: string;
  agencyHeaderLine1: string;
  agencyHeaderLine2: string;
  title: string;
  subtitle: string;
  bodyText: string;
  officialName: string;
  officialTitle: string;
  signatoryUserId: string | null;
  signatoryName: string;
  signatoryTitle: string;
  footerNote: string;
  fields: CertificateFieldPlacement[];
  updatedAt: string;
}

export interface AgencyRecord {
  id: string;
  name: string;
  acronym: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface QueueTicket {
  id: string;
  code: string;
  number: number;
  issuedAt: string;
  calledAt: string | null;
  completedAt: string | null;
  status: 'waiting' | 'serving' | 'completed';
  deviceFingerprint?: string;
}

export interface QueueStation {
  id: string;
  name: string;
  prefix: string;
  description: string;
  assignedUserIds: string[];
  lastIssuedNumber: number;
  currentNumber: number;
  currentTicketCode: string | null;
  tickets: QueueTicket[];
  updatedAt: string;
}

export type PortalMediaType = 'image' | 'video' | 'pdf';

export interface PortalMedia {
  id: string;
  title: string;
  caption: string;
  type: PortalMediaType;
  url: string;
  durationSeconds: number;
  order: number;
  active: boolean;
  uploadedByName: string;
  createdAt: string;
}

export interface InventoryItemType {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  code: string;
  itemTypeId: string;
  itemTypeName: string;
  quantity: number;
  unit: string;
  restockAmount: number;
  criticalAmount: number;
  stockScope: 'general' | 'assigned';
  assignedUserId: string | null;
  assignedUserName: string | null;
  createdAt: string;
  updatedAt: string;
}

export type InventoryActionType = 'encode' | 'restock' | 'assign' | 'takeout';

export interface InventoryLog {
  id: string;
  action: InventoryActionType;
  itemId: string;
  itemName: string;
  itemCode: string;
  quantityChange: number;
  previousQuantity: number;
  newQuantity: number;
  unit: string;
  actorUserId: string;
  actorName: string;
  targetUserId: string | null;
  targetUserName: string | null;
  note: string;
  serverTimestamp: string;
}

export type InternalRequestCategory =
  | 'documents'
  | 'records'
  | 'ict_support'
  | 'supplies'
  | 'maintenance'
  | 'other';

export type InternalRequestPriority = 'normal' | 'urgent' | 'critical';
export type InternalRequestStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';

export interface TaggedRequestRef {
  id: string;
  referenceCode: string;
  title: string;
  category: InternalRequestCategory;
  priority: InternalRequestPriority;
  status: InternalRequestStatus;
  imageCount?: number;
}

export interface InternalRequest {
  id: string;
  referenceCode: string;
  title: string;
  description: string;
  category: InternalRequestCategory;
  priority: InternalRequestPriority;
  status: InternalRequestStatus;
  requesterId: string;
  requesterName: string;
  requesterPosition: string;
  targetUserId: string;
  targetUserName: string;
  targetUserPosition: string;
  resolutionNote: string;
  imageUrls?: string[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AccountProfileStats {
  serverTime: string;
  memberSince: string;
  accountTypes: string[];
  walkInsHandled: number;
  walkInsCompleted: number;
  walkInsActive: number;
  avgHandlingSeconds: number;
  queueStationsAssigned: number;
  inventoryActions: number;
  inventoryAssignedItems: number;
  chatMessagesSent: number;
  requestsSent: number;
  requestsReceived: number;
  requestsPending: number;
  requestsCompleted: number;
}

export interface ChatReplyRef {
  id: string;
  senderId: string;
  senderName: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderPosition: string;
  content: string;
  taggedRequest?: TaggedRequestRef | null;
  replyTo?: ChatReplyRef | null;
  createdAt: string;
}

export interface ChatChannelPreview {
  content: string;
  senderId: string;
  senderName: string;
  createdAt: string;
}

export interface ChatUnreadSummary {
  unreadByChannel: Record<string, number>;
  lastReadByChannel: Record<string, string>;
  latestByChannel: Record<string, ChatChannelPreview>;
  totalUnread: number;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: 'walkin' | 'walkin_accepted' | 'chat' | 'queue' | 'inventory' | 'security' | 'request';
  title: string;
  body: string;
  voicePhrase: string | null;
  targetModule: string | null;
  relatedId: string | null;
  read: boolean;
  createdAt: string;
}

export interface SecurityIncident {
  id: string;
  userId: string | null;
  username: string;
  fullName: string;
  eventType: 'clock_drift' | 'account_unlocked' | 'account_locked_manual' | 'it_panel_login' | 'password_reset';
  clientTime: string | null;
  serverTime: string;
  driftSeconds: number | null;
  detail: string;
  createdAt: string;
}

export interface CompanySettings {
  companyName: string;
  companyLogo: string;
  portalLogoUrl: string;
  kioskBackgroundUrl: string;
  marqueeItems: string[];
  slideDurationSeconds: number;
  voicePhraseTemplate: string;
  updatedAt: string;
}

export interface AndroidAppRelease {
  id: string;
  fileName: string;
  originalName: string;
  version: string;
  releaseNotes: string;
  sizeBytes: number;
  downloadUrl: string;
  uploadedByName: string;
  uploadedAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface NavigationFocus {
  module: string;
  id?: string | null;
  subTab?: string | null;
  filter?: string | null;
  nonce: number;
}

