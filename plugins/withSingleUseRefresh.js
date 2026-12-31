const { withMainApplication } = require('expo/config-plugins');

const marker = '// PikUme single-use refresh';

const nativeCode = `
// PikUme single-use refresh
private fun installPikumeSingleUseRefresh() {
  com.facebook.react.modules.network.NetworkingModule.setCustomClientBuilder { builder ->
    builder.addInterceptor { chain ->
      val request = chain.request()
      val body = request.body
      if (request.method != "POST" || request.url.encodedPath != "/api/mobile/auth/reissue" || body == null) {
        chain.proceed(request)
      } else {
        val singleUseBody = object : okhttp3.RequestBody() {
          override fun contentType() = body.contentType()
          override fun contentLength() = body.contentLength()
          override fun isOneShot() = true
          override fun writeTo(sink: okio.BufferedSink) = body.writeTo(sink)
        }
        chain.proceed(request.newBuilder().method(request.method, singleUseBody).build())
      }
    }
  }
}
`;

function addSingleUseRefresh(source, language) {
  if (language !== 'kt') throw new Error('Single-use refresh requires a Kotlin MainApplication.');
  if (source.includes(marker)) return source;
  const onCreate = /override fun onCreate\(\)\s*\{\s*super\.onCreate\(\)/;
  if (!onCreate.test(source)) throw new Error('Cannot locate MainApplication.onCreate.');
  return source.replace(onCreate, (match) => match + '\n    installPikumeSingleUseRefresh()') + nativeCode;
}

function withSingleUseRefresh(config) {
  return withMainApplication(config, (mod) => {
    mod.modResults.contents = addSingleUseRefresh(mod.modResults.contents, mod.modResults.language);
    return mod;
  });
}

module.exports = withSingleUseRefresh;
module.exports.addSingleUseRefresh = addSingleUseRefresh;
