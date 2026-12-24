const activity = 'app.whattoeat.personalai.PersonalAiActivity';
const page = 'pages/personal-ai/index';

export function patchAndroid(manifest, source, kotlin = false) {
  if (!/<application\b/.test(manifest) || !manifest.includes('</application>'))
    throw Error('Could not identify the Android application element.');
  if (!manifest.includes('android.permission.INTERNET'))
    manifest = manifest.replace(/<application\b/, '<uses-permission android:name="android.permission.INTERNET" />\n    <application');
  for (const permission of ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION']) {
    const name = 'android.permission.' + permission;
    if (!manifest.includes(name)) manifest = manifest.replace(/<application\b/, '<uses-permission android:name="' + name + '" />\n    <application');
  }
  if (!manifest.includes('app.whattoeat.personalai.NearbyActivity')) {
    manifest = manifest.replace('</application>', '    <activity android:name="app.whattoeat.personalai.NearbyActivity" ' +
      'android:exported="false" android:label="附近吃什么" android:theme="@android:style/Theme.Material.Light" />\n    </application>');
  }
  if (!manifest.includes(activity)) {
    const screen = '<activity android:name="' + activity +
      '" android:exported="false" android:label="我的 AI" android:theme="@android:style/Theme.Material.Light" ' +
      'android:configChanges="orientation|screenSize|keyboardHidden" />';
    manifest = manifest.replace('</application>', '    ' + screen + '\n    </application>');
  }

  if (!source.includes(activity + '.attach(this)')) {
    const call = /([ \t]*)\bsuper\s*\.\s*onCreate\s*\([^;{}]*?\)[ \t]*;?/gm;
    if (Array.from(source.matchAll(call)).length !== 1)
      throw Error('Expected a single super.onCreate call in the launcher activity.');
    source = source.replace(call, (match, indent) => match.trimEnd() + '\n' +
      indent + activity + '.attach(this)' + (kotlin ? '' : ';') + '\n' + indent);
  }
  return { manifest, source };
}

export function patchWeChat(app, home) {
  const config = JSON.parse(app.replace(/^\uFEFF/, ''));
  if (!Array.isArray(config.pages) || !config.pages.includes('pages/home/index'))
    throw Error('Expected pages/home/index in the WeChat app.json page list.');
  if (!config.pages.includes(page)) config.pages.push(page);
  config.permission ||= {};
  config.permission['scope.userLocation'] ||= { desc: '仅在你点击附近搜索时，使用当前位置查找周边餐厅' };
  config.requiredPrivateInfos ||= [];
  if (!config.requiredPrivateInfos.includes('getLocation')) config.requiredPrivateInfos.push('getLocation');
  app = JSON.stringify(config, null, 2) + '\n';
  if (!home.includes('url="/' + page + '"')) {
    home = home.trimEnd() + '\n<navigator url="/' + page + '" hover-class="navigator-hover" ' +
      'style="position:fixed;z-index:90;right:28rpx;bottom:calc(148rpx + env(safe-area-inset-bottom));' +
      'background:#ad391e;color:white;border-radius:46rpx;padding:20rpx 32rpx;font-size:28rpx;' +
      'font-weight:600;box-shadow:0 6rpx 24rpx rgba(80,42,12,.15)">我的 AI ↗</navigator>\n';
  }
  return { app, home };
}

export function wechatModule(source) {
  if (!source.includes('export function createService(')) throw Error('Unknown AI service version.');
  return source.replace(/^export /gm, '') + '\nmodule.exports = { createService, Problem }\n';
}

export function extraEndpoints(list) {
  return [...new Set(list.map(value => {
    const base = value.trim().replace(/\/+$/, '');
    if (!/^https:\/\/[a-zA-Z0-9.-]+(?:\/[a-zA-Z0-9_.~-]+)*$/.test(base) ||
        new URL(base).href.replace(/\/+$/, '') !== base)
      throw Error('Use an HTTPS base URL with a lowercase hostname and no query, credentials or port.');
    return base;
  }))];
}
