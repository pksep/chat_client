import { expect, test } from 'bun:test';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign
} from 'node:crypto';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createDesktopManifest,
  desktopReleaseAssetName,
  desktopUpdateEndpoint,
  releaseVersion,
  updaterFileFor,
  verifyDesktopArtifact
} from '../scripts/desktop-release';
import {
  desktopBuildMatrix,
  desktopReleaseScope,
  desktopReleaseTargets,
  verifyDesktopBuildSource
} from '../.github/scripts/desktop-release-targets.mjs';

test('повторная публикация подтверждает коммит checkout и версию пакетов, а не SHA сценария CI', () => {
  const commit = '33350f851d3b994750e711f216ff1cfe0beca69a';
  for (const executable of [
    '/opt/homebrew/bin/git',
    '"C:\\Git\\bin\\git.exe"'
  ]) {
    const log = `2026-12-04T09:00:00Z [command]${executable} log -1 --format=%H\n2026-12-04T09:00:01Z ${commit}\n2026-12-04T09:00:02Z   DESKTOP_VERSION: 1.63.3\n`;
    expect(() => verifyDesktopBuildSource(log, commit, '1.63.3')).not.toThrow();
    expect(() =>
      verifyDesktopBuildSource(log, 'a'.repeat(40), '1.63.3')
    ).toThrow();
    expect(() => verifyDesktopBuildSource(log, commit, '1.63.2')).toThrow();
    expect(() =>
      verifyDesktopBuildSource(log.replace('[command]', ''), commit, '1.63.3')
    ).toThrow();
    expect(() =>
      verifyDesktopBuildSource(log.replace(commit, 'short'), commit, '1.63.3')
    ).toThrow();
  }
});

test('отдельный Linux-выпуск исключает Windows/macOS и использует свой канал', () => {
  expect(desktopReleaseTargets('linux')).toEqual(['linux-x86_64']);
  expect(desktopBuildMatrix('linux').include).toEqual([
    expect.objectContaining({ os: 'ubuntu-22.04', platform: 'linux-x86_64' })
  ]);
  expect(desktopReleaseTargets('all')).toHaveLength(4);
  expect(
    desktopBuildMatrix('all', 'macos-15').include.find(
      build => build.platform === 'darwin-aarch64'
    )?.os
  ).toBe('macos-15');
  expect(desktopUpdateEndpoint('stable', 'linux')).toBe(
    'https://github.com/pksep/chat_client/releases/download/desktop-linux-stable/latest.json'
  );
  expect(desktopUpdateEndpoint('beta', 'linux')).toBe(
    'https://github.com/pksep/chat_client/releases/download/desktop-linux-beta/latest.json'
  );
  expect(() => desktopReleaseScope('android')).toThrow();
  expect(() => desktopBuildMatrix('all', 'unknown')).toThrow();
});

test('Windows и обе архитектуры macOS выпускаются через отдельные каналы', () => {
  for (const [scope, target] of [
    ['windows', 'windows-x86_64'],
    ['macos-arm64', 'darwin-aarch64'],
    ['macos-x64', 'darwin-x86_64']
  ]) {
    expect(desktopReleaseTargets(scope)).toEqual([target]);
    expect(desktopUpdateEndpoint('stable', scope)).toBe(
      `https://github.com/pksep/chat_client/releases/download/desktop-${scope}-stable/latest.json`
    );
  }
});

test('Windows/macOS дополняют существующий выпуск без повторной сборки Linux', () => {
  expect(desktopReleaseTargets('windows-macos')).toEqual([
    'windows-x86_64',
    'darwin-aarch64',
    'darwin-x86_64'
  ]);
  expect(desktopUpdateEndpoint('stable', 'windows-macos')).toBe(
    desktopUpdateEndpoint('stable')
  );
});

test('Linux-манифест содержит только новый Linux-пакет и сохраняет общий feed', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sep-updater-linux-'));
  try {
    const packages = path.join(directory, 'packages', 'linux-x86_64');
    const output = path.join(directory, 'linux-publish');
    const stable = path.join(directory, 'all-publish', 'stable');
    await mkdir(packages, { recursive: true });
    await mkdir(stable, { recursive: true });
    const previous = JSON.stringify({ version: '1.62.0', platforms: {} });
    await writeFile(path.join(stable, 'latest.json'), previous);
    await writeFile(path.join(packages, 'Chat.AppImage'), 'fixture');
    await expect(
      createDesktopManifest(path.dirname(packages), output, '1.62.1', 'linux')
    ).rejects.toThrow();
    await writeFile(
      path.join(packages, 'Chat.AppImage.sig'),
      Buffer.from('untrusted comment: test\nfixture').toString('base64')
    );
    const manifest = await createDesktopManifest(
      path.dirname(packages),
      output,
      '1.62.1',
      'linux'
    );
    expect(Object.keys(manifest.platforms)).toEqual(['linux-x86_64']);
    expect(manifest.version).toBe('1.62.1');
    expect(manifest.platforms['linux-x86_64'].url).toContain('/v1.62.1/');
    expect(await readFile(path.join(stable, 'latest.json'), 'utf8')).toBe(
      previous
    );
    await expect(
      createDesktopManifest(path.dirname(packages), output, '1.62.1')
    ).rejects.toThrow();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('иконки Tauri совместимы с ICNS: RGBA8 и корректная retina-плотность', async () => {
  const configUrl = new URL('../src-tauri/tauri.conf.json', import.meta.url);
  const config = await Bun.file(configUrl).json();
  const pngIcons = (config.bundle.icon as string[]).filter(icon =>
    icon.endsWith('.png')
  );
  expect(pngIcons.length).toBeGreaterThan(0);
  for (const icon of pngIcons) {
    const bytes = Buffer.from(
      await Bun.file(new URL(icon, configUrl)).arrayBuffer()
    );
    expect([...bytes.subarray(0, 8)]).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10
    ]);
    expect(bytes[24], `${icon}: 8-битные каналы`).toBe(8);
    expect(bytes[25], `${icon}: RGBA`).toBe(6);
    const width = bytes.readUInt32BE(16);
    expect(bytes.readUInt32BE(20)).toBe(width);
    const sizes = icon.includes('@2x')
      ? [32, 64, 256, 512, 1024]
      : [16, 32, 128, 256, 512];
    expect(sizes, `${icon}: допустимый размер ICNS`).toContain(width);
  }
});

test('версии, prerelease и выбор правильного пакета для обновлений', () => {
  expect(releaseVersion('v1.48.7')).toBe('1.48.7');
  expect(releaseVersion('v1.49.0-beta.1')).toBe('1.49.0-beta.1');
  expect(desktopUpdateEndpoint('stable')).toBe(
    'https://github.com/pksep/chat_client/releases/download/desktop-stable/latest.json'
  );
  expect(desktopUpdateEndpoint('beta')).toBe(
    'https://github.com/pksep/chat_client/releases/download/desktop-beta/latest.json'
  );
  expect(desktopReleaseAssetName('darwin-aarch64', 'SEP Chat.app.tar.gz')).toBe(
    'darwin-aarch64-SEP-Chat.app.tar.gz'
  );
  expect(desktopReleaseAssetName('darwin-aarch64', 'СЭП Чат.app.tar.gz')).toBe(
    'darwin-aarch64-SEP-Chat.app.tar.gz'
  );
  expect(
    desktopReleaseAssetName('linux-x86_64', 'sep-chat_1.60.3_amd64.AppImage')
  ).toBe('linux-x86_64-SEP-Chat_1.60.3_amd64.AppImage');
  for (const invalid of ['main', '../1.2.3', 'v1.2.3;rm', '1.2'])
    expect(() => releaseVersion(invalid)).toThrow();
  expect(
    updaterFileFor('windows-x86_64', [
      'Chat.msi',
      'Chat-setup.exe',
      'Chat-setup.exe.sig'
    ])
  ).toBe('Chat-setup.exe');
  expect(() => updaterFileFor('linux-x86_64', ['Chat.deb'])).toThrow();
  expect(() =>
    updaterFileFor('windows-x86_64', ['A-setup.exe', 'B-setup.exe'])
  ).toThrow();
});

test('подлинная криптографическая проверка Minisign: чужой ключ и изменение байтов отклоняются', async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), 'sep-updater-signature-')
  );
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const keyId = randomBytes(8);
    const rawKey = Buffer.concat([
      Buffer.from('Ed'),
      keyId,
      publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
    ]);
    const pubkey = Buffer.from(
      `untrusted comment: test\n${rawKey.toString('base64')}\n`
    ).toString('base64');
    const data = Buffer.from('Signed update package');
    const signatureBytes = sign(
      null,
      createHash('blake2b512').update(data).digest(),
      privateKey
    );
    const comment = 'test fixture';
    const global = sign(
      null,
      Buffer.concat([signatureBytes, Buffer.from(comment)]),
      privateKey
    );
    const signature = Buffer.from(
      `untrusted comment: test\n${Buffer.concat([Buffer.from('ED'), keyId, signatureBytes]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`
    ).toString('base64');
    const file = path.join(directory, 'package.exe');
    await writeFile(file, data);
    await verifyDesktopArtifact(file, signature, pubkey);
    await writeFile(file, Buffer.from('Tampered update package'));
    await expect(
      verifyDesktopArtifact(file, signature, pubkey)
    ).rejects.toThrow('Подпись');
    const wrong = Buffer.from(rawKey);
    wrong[2] ^= 1;
    const wrongKey = Buffer.from(
      `untrusted comment: test\n${wrong.toString('base64')}\n`
    ).toString('base64');
    await expect(
      verifyDesktopArtifact(file, signature, wrongKey)
    ).rejects.toThrow('другим ключом');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('манифест публикуется только при наличии всех платформ и подписей', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sep-updater-manifest-'));
  try {
    const packages = path.join(directory, 'packages');
    await mkdir(packages);
    await expect(
      createDesktopManifest(packages, directory, '1.48.7')
    ).rejects.toThrow();
    const fileNames = {
      'windows-x86_64': 'Chat-setup.exe',
      'linux-x86_64': 'Chat.AppImage',
      'darwin-x86_64': 'Chat.app.tar.gz',
      'darwin-aarch64': 'Chat.app.tar.gz'
    };
    for (const [target, file] of Object.entries(fileNames)) {
      await mkdir(path.join(packages, target));
      await writeFile(path.join(packages, target, file), 'fixture');
      await writeFile(
        path.join(packages, target, `${file}.sig`),
        Buffer.from('untrusted comment: test\nfixture').toString('base64')
      );
    }
    const manifest = await createDesktopManifest(packages, directory, '1.48.7');
    expect(Object.keys(manifest.platforms)).toHaveLength(4);
    expect(manifest.platforms['windows-x86_64'].url).toBe(
      'https://github.com/pksep/chat_client/releases/download/v1.48.7/windows-x86_64-Chat-setup.exe'
    );
    expect(manifest.platforms['darwin-aarch64'].url).not.toBe(
      manifest.platforms['darwin-x86_64'].url
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
