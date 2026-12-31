const fs = require('node:fs');
const path = require('node:path');

const supportedVersions = new Set(['55.0.8', '55.0.18']);
const call = '      saveEncryptedItem(encryptedItem, prefs, keychainAwareKey, options.requireAuthentication, options.keychainService)';
const replacement = `      if (!saveEncryptedItem(encryptedItem, prefs, keychainAwareKey, options.requireAuthentication, options.keychainService)) {
        throw WriteException("Could not write to SecureStore", key, options.keychainService)
      }`;

function patchSource(source, version) {
  if (!supportedVersions.has(version)) {
    throw new Error(`Unsupported expo-secure-store version: ${version}. Review the Android write patch.`);
  }
  if (source.includes(replacement)) return source;
  if (source.split(call).length !== 2) {
    throw new Error('Cannot locate the expected SecureStore Android write call.');
  }
  return source.replace(call, replacement);
}

function applyPatch(packageRoot) {
  const version = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
  const file = path.join(packageRoot, 'android/src/main/java/expo/modules/securestore/SecureStoreModule.kt');
  const source = fs.readFileSync(file, 'utf8');
  const patched = patchSource(source, version);
  if (patched !== source) fs.writeFileSync(file, patched);
}

if (require.main === module) {
  applyPatch(path.dirname(require.resolve('expo-secure-store/package.json')));
}

module.exports = { patchSource, applyPatch };
