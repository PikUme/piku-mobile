const { addSingleUseRefresh } = require('../../plugins/withSingleUseRefresh') as {
  addSingleUseRefresh: (source: string, language: string) => string;
};
const appConfig = require('../../app.json') as { expo: { plugins: unknown[] } };

const mainApplication = `package com.example
class MainApplication {
  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}`;

it('registers the Android config plugin in the app configuration', () => {
  expect(appConfig.expo.plugins).toContain('./plugins/withSingleUseRefresh');
});

it('installs the single-use body interceptor once before React starts', () => {
  const result = addSingleUseRefresh(mainApplication, 'kt');
  expect(result.indexOf('installPikumeSingleUseRefresh()')).toBeLessThan(result.indexOf('loadReactNative'));
  expect(result).toContain('NetworkingModule.setCustomClientBuilder');
  expect(result).toContain('request.method != "POST"');
  expect(result).toContain('request.url.encodedPath != "/api/mobile/auth/reissue"');
  expect(result).toContain('override fun isOneShot() = true');
  expect(result).toContain('body.writeTo(sink)');
  expect(addSingleUseRefresh(result, 'kt')).toBe(result);
});

it('fails when the Android application template cannot be patched', () => {
  expect(() => addSingleUseRefresh(mainApplication, 'java')).toThrow('Kotlin');
  expect(() => addSingleUseRefresh('class MainApplication {}', 'kt')).toThrow('onCreate');
});
