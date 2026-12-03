import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  writeFile
} from 'node:fs/promises';
import path from 'node:path';

if (process.platform !== 'linux') throw new Error('Нужна Linux-среда сборки');
const image = path.resolve(process.argv[2] || '');
if (!image.endsWith('.AppImage')) throw new Error('Укажите собранную AppImage');
await mkdir('.codex', { recursive: true });
const root = await mkdtemp(path.resolve('.codex/linux-native-runtime-'));
await chmod(image, 0o755);
execFileSync(image, ['--appimage-extract'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit']
});
const runtime = path.join(root, 'squashfs-root');
await readFile(path.join(runtime, 'AppRun'));
await writeFile(
  path.join(runtime, '.sep-chat-call-runtime'),
  'sep-chat-webkit-webrtc\n'
);
const config = JSON.parse(
  await readFile('.codex/desktop-release.config.json', 'utf8')
);
config.bundle ??= {};
config.bundle.createUpdaterArtifacts = false;
config.bundle.linux ??= {};
for (const format of ['deb', 'rpm']) {
  config.bundle.linux[format] ??= {};
  config.bundle.linux[format].files = {
    ...config.bundle.linux[format].files,
    '/usr/lib/sep-chat/runtime': runtime
  };
}
const output = path.join(root, 'native-packages.config.json');
await writeFile(output, JSON.stringify(config));
execFileSync(
  process.execPath,
  [
    'run',
    'tauri',
    'bundle',
    '--ci',
    '--config',
    output,
    '--bundles',
    'deb,rpm'
  ],
  { stdio: 'inherit' }
);
for (const format of ['deb', 'rpm']) {
  const directory = path.resolve('src-tauri/target/release/bundle', format);
  const packages = (await readdir(directory)).filter(file =>
    file.endsWith(`.${format}`)
  );
  if (packages.length !== 1)
    throw new Error(`Нужен ровно один пакет ${format}`);
  execFileSync(
    process.execPath,
    [
      'run',
      'tauri',
      'signer',
      'sign',
      '--app-version',
      config.version,
      path.join(directory, packages[0])
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
}
