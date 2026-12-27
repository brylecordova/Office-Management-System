# CivicDesk Mobile Companion (Push Notifications)

This folder provides the ready-to-wire push notification contract for the CivicDesk mobile app (Expo / React Native or Flutter) when pushing this repository to GitHub.

## Server Endpoints Already Implemented
- `POST /api/push/register` — Registers a mobile device push token (`token`, `platform: 'android' | 'ios' | 'web'`).
- `GET /api/notifications` — Fetches unread and recent notifications for the authenticated user.
- `POST /api/notifications/:id/read` — Marks a notification as read.
- `WS /ws?token=<bearerToken>` — Streams live `notification:new`, `walkin:updated`, `chat:message`, `queue:updated`, and `user:locked` events.

## Recommended Mobile Push Setup (GitHub + Expo)
1. Initialize an Expo app in `mobile-app/` with `npx create-expo-app`.
2. Copy `pushNotifications.ts` into the mobile app and install `expo-notifications` and `expo-device`.
3. Configure `FCM_SERVER_KEY` (or Expo Push Service endpoint) in your deployment secrets.
4. Trigger notifications from the Front Desk in Walk-In Client Management — both the mobile device push token queue and the web voice announcer receive the event immediately.

## Default Mobile App Icon
- `mobile/assets/icon.png` and `mobile/assets/adaptive-icon.png` are pre-populated with the uploaded Civil Service Commission logo (`/assets/aistudio/images_310155cb.png`).
- `mobile/app.json` configures both iOS and Android adaptive icons to use this image by default.

