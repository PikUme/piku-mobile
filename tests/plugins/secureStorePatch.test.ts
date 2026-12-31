const { patchSource } = require('../../scripts/patch-secure-store-android.cjs') as {
  patchSource: (source: string, version: string) => string;
};

const call = '      saveEncryptedItem(encryptedItem, prefs, keychainAwareKey, options.requireAuthentication, options.keychainService)';

it.each(['55.0.8', '55.0.18'])('checks the Android commit result for %s idempotently', (version) => {
  const patched = patchSource(call, version);
  expect(patched).toContain('if (!saveEncryptedItem(');
  expect(patched).toContain('throw WriteException(');
  expect(patchSource(patched, version)).toBe(patched);
});

it('rejects unknown versions and unexpected source', () => {
  expect(() => patchSource(call, '55.0.19')).toThrow('Unsupported');
  expect(() => patchSource('unexpected source', '55.0.8')).toThrow('Cannot locate');
});

it('builds only expo-secure-store from source on Android', () => {
  const packageConfig = require('../../package.json') as {
    expo: { autolinking: { android: { buildFromSource: string[] } } };
  };
  expect(packageConfig.expo.autolinking.android.buildFromSource).toEqual(['expo-secure-store']);
});
