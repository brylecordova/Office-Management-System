import mongoose from 'mongoose';

/**
 * Mongoose Schema definitions for full MongoDB persistence when MONGODB_URI is configured.
 * These mirror the exact document structure used by the server database adapter.
 */
const genericSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
  },
  { strict: false, versionKey: false },
);

export const MongoStateModel =
  mongoose.models.CivicDeskState ||
  mongoose.model(
    'CivicDeskState',
    new mongoose.Schema(
      {
        key: { type: String, required: true, unique: true },
        payload: { type: mongoose.Schema.Types.Mixed, required: true },
        updatedAt: { type: Date, default: Date.now },
      },
      { versionKey: false },
    ),
  );

export const MongoCollections = {
  users: mongoose.models.CivicUser || mongoose.model('CivicUser', genericSchema, 'users'),
  accountTypes:
    mongoose.models.CivicAccountType || mongoose.model('CivicAccountType', genericSchema, 'account_types'),
  walkIns:
    mongoose.models.CivicWalkIn || mongoose.model('CivicWalkIn', genericSchema, 'walk_in_transactions'),
  queueStations:
    mongoose.models.CivicQueueStation || mongoose.model('CivicQueueStation', genericSchema, 'queue_stations'),
  portalMedia:
    mongoose.models.CivicPortalMedia || mongoose.model('CivicPortalMedia', genericSchema, 'portal_media'),
  inventoryTypes:
    mongoose.models.CivicInventoryType || mongoose.model('CivicInventoryType', genericSchema, 'inventory_item_types'),
  inventoryItems:
    mongoose.models.CivicInventoryItem || mongoose.model('CivicInventoryItem', genericSchema, 'inventory_items'),
  inventoryLogs:
    mongoose.models.CivicInventoryLog || mongoose.model('CivicInventoryLog', genericSchema, 'inventory_logs'),
  chatMessages:
    mongoose.models.CivicChatMessage || mongoose.model('CivicChatMessage', genericSchema, 'chat_messages'),
  notifications:
    mongoose.models.CivicNotification || mongoose.model('CivicNotification', genericSchema, 'notifications'),
  securityIncidents:
    mongoose.models.CivicSecurityIncident ||
    mongoose.model('CivicSecurityIncident', genericSchema, 'security_incidents'),
};
