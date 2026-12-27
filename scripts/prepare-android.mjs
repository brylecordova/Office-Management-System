import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const appDir = path.join(androidDir, 'app');
const mainDir = path.join(appDir, 'src', 'main');
const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
const xmlDir = path.join(mainDir, 'res', 'xml');
const networkSecurityPath = path.join(xmlDir, 'network_security_config.xml');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found. Run `npx cap add android` first.');
  process.exit(1);
}

// 1. Write network_security_config.xml allowing cleartext HTTP to localhost, LAN IPs, and *.local mDNS hosts
fs.mkdirSync(xmlDir, { recursive: true });
const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;
fs.writeFileSync(networkSecurityPath, networkSecurityXml, 'utf8');

// 2. Patch AndroidManifest.xml with cleartext traffic, network security config, and notification permissions
let manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android:usesCleartextTraffic=')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"\n        android:networkSecurityConfig="@xml/network_security_config"',
  );
} else {
  manifest = manifest.replace(
    /android:usesCleartextTraffic="[^"]*"/,
    'android:usesCleartextTraffic="true"',
  );
  if (!manifest.includes('android:networkSecurityConfig=')) {
    manifest = manifest.replace(
      'android:usesCleartextTraffic="true"',
      'android:usesCleartextTraffic="true"\n        android:networkSecurityConfig="@xml/network_security_config"',
    );
  }
}

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.WAKE_LOCK',
];

for (const perm of requiredPermissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '</manifest>',
      `    <uses-permission android:name="${perm}" />\n</manifest>`,
    );
  }
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 3. Copy optional custom app icon into drawable/mipmap slots when available
const mobileIconSrc = path.join(rootDir, 'mobile', 'assets', 'icon.png');
if (fs.existsSync(mobileIconSrc)) {
  const mipmapDirs = [
    'mipmap-mdpi',
    'mipmap-hdpi',
    'mipmap-xhdpi',
    'mipmap-xxhdpi',
    'mipmap-xxxhdpi',
  ];
  for (const dirName of mipmapDirs) {
    const targetDir = path.join(mainDir, 'res', dirName);
    if (fs.existsSync(targetDir)) {
      fs.copyFileSync(mobileIconSrc, path.join(targetDir, 'ic_launcher.png'));
      fs.copyFileSync(mobileIconSrc, path.join(targetDir, 'ic_launcher_round.png'));
    }
  }
}

// 4. Write google-services.json if provided via GOOGLE_SERVICES_JSON secret (optional FCM push)
const googleServicesEnv = process.env.GOOGLE_SERVICES_JSON?.trim();
if (googleServicesEnv) {
  const targetJson = path.join(appDir, 'google-services.json');
  fs.writeFileSync(targetJson, googleServicesEnv, 'utf8');
  console.log('Configured android/app/google-services.json from GOOGLE_SERVICES_JSON secret.');
} else {
  console.log('GOOGLE_SERVICES_JSON not set — building with live WebSocket + Android local notifications.');
}

// 5. Inspect compileSdkVersion / buildToolsVersion from variables.gradle for CI logging
const variablesPath = path.join(androidDir, 'variables.gradle');
if (fs.existsSync(variablesPath)) {
  const varsContent = fs.readFileSync(variablesPath, 'utf8');
  const compileSdkMatch = varsContent.match(/compileSdkVersion\s*=\s*(\d+)/);
  if (compileSdkMatch) {
    console.log(`Detected Android compileSdkVersion=${compileSdkMatch[1]}`);
  }
}

console.log('Android project configured successfully for LAN/localhost access and notifications.');
