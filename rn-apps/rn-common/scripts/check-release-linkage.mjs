// Release linkage policy shared by MatonOS Expo apps (run from the app directory
// via `npm run check:release-linkage`; tools/build-apps.sh calls it after Gradle).
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
for (const required of ['expo', 'react', 'react-native']) {
  if (!deps[required]) throw new Error(`${packageJson.name}: missing required dependency ${required}`);
}
if (Object.keys(deps).some((name) => name.startsWith('react-native-paper'))) {
  throw new Error(`${packageJson.name}: must not use react-native-paper`);
}
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
if (Object.keys(lock.packages ?? {}).some((name) => name.includes('react-native-paper'))) {
  throw new Error(`${packageJson.name}: react-native-paper is locked transitively`);
}
const modulesDir = path.join(root, 'modules');
const modules = fs.existsSync(modulesDir) ? fs.readdirSync(modulesDir) : [];
for (const name of modules) {
  const config = path.join(modulesDir, name, 'expo-module.config.json');
  if (!fs.existsSync(config)) continue;
  const android = JSON.parse(fs.readFileSync(config, 'utf8')).android?.modules ?? [];
  if (android.length === 0) throw new Error(`${packageJson.name}: local module ${name} registers no Android module`);
}
console.log(`Release linkage policy OK for ${packageJson.name}: no paper, ${modules.length} local module(s).`);
