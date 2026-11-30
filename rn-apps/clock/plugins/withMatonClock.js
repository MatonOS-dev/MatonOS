const { withAppBuildGradle, withGradleProperties } = require("@expo/config-plugins");

module.exports = function withMatonClock(config) {
  config = withGradleProperties(config, (mod) => {
    const values = new Map(mod.modResults.filter((entry) => entry.type === "property").map((entry) => [entry.key, entry]));
    for (const [key, value] of [["reactNativeArchitectures", "x86_64"], ["reactNativeDevServerPort", "8085"]]) {
      const entry = values.get(key);
      if (entry) entry.value = value;
      else mod.modResults.push({ type: "property", key, value });
    }
    return mod;
  });
  config = withAppBuildGradle(config, (mod) => {
    const marker = "// MatonOS Clock Android 12+ x86_64 build settings";
    if (!mod.modResults.contents.includes(marker)) {
      mod.modResults.contents += `\n${marker}\nandroid {\n  defaultConfig { minSdkVersion 32; ndk { abiFilters "x86_64" } }\n}\n`;
    }
    return mod;
  });
  return config;
};
