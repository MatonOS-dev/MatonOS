const {withAndroidManifest, withAppBuildGradle} = require('@expo/config-plugins');

module.exports = function withScreenshot(config) {
  config = withAppBuildGradle(config, mod => {
    const replacements = [
      ['compileSdk rootProject.ext.compileSdkVersion', 'compileSdk 37'],
      ['minSdkVersion rootProject.ext.minSdkVersion', 'minSdkVersion 37'],
      ['targetSdkVersion rootProject.ext.targetSdkVersion', 'targetSdkVersion 37'],
    ];
    for (const [from, to] of replacements) {
      if (!mod.modResults.contents.includes(from)) throw new Error(`Could not set Android 17 SDK level: missing ${from}`);
      mod.modResults.contents = mod.modResults.contents.replace(from, to);
    }
    return mod;
  });
  return withAndroidManifest(config, mod => {
    const app = mod.modResults.manifest.application?.[0];
    if (!app) throw new Error('Screenshot manifest has no application');
    const main = (app.activity ?? []).find(item => item.$['android:name'] === '.MainActivity');
    if (!main) throw new Error('Expo MainActivity missing from generated manifest');
    main.$['android:launchMode'] = 'singleTask';
    main['intent-filter'] = main['intent-filter'] ?? [];
    main['intent-filter'].push({
      action: [{$:{'android:name':'android.intent.action.VIEW'}}],
      category: [
        {$:{'android:name':'android.intent.category.DEFAULT'}},
        {$:{'android:name':'android.intent.category.BROWSABLE'}},
      ],
      data: [{$:{'android:scheme':'matonos-screenshot','android:host':'capture'}}],
    });
    main['meta-data'] = main['meta-data'] ?? [];
    if (!main['meta-data'].some(item => item.$['android:name'] === 'android.app.shortcuts')) {
      main['meta-data'].push({$:{'android:name':'android.app.shortcuts','android:resource':'@xml/shortcuts'}});
    }
    return mod;
  });
};
