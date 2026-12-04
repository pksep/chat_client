export const desktopReleaseScope = (value = 'all') => {
  if (!['all', 'linux', 'windows-macos'].includes(value))
    throw new Error(
      'Допустимые платформы выпуска: all, linux или windows-macos'
    );
  return value;
};

export function verifyDesktopBuildSource(log, commit, version) {
  const lines = String(log)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map(line => line.replace(/^\d{4}-\d{2}-\d{2}T\S+Z\s+/, '').trim());
  const checkout = lines.findIndex(
    line => line.startsWith('[command]') && /\slog -1 --format=%H$/.test(line)
  );
  if (
    checkout < 0 ||
    !/^[0-9a-f]{40}$/.test(commit) ||
    lines[checkout + 1] !== commit ||
    !lines.includes(`DESKTOP_VERSION: ${version}`)
  )
    throw new Error(
      'В исходной сборке не подтверждены коммит и версия выпуска'
    );
}

export const desktopBuildMatrix = (
  scope = 'all',
  macosRunner = 'macos-latest'
) => {
  desktopReleaseScope(scope);
  if (!['macos-latest', 'macos-15'].includes(macosRunner))
    throw new Error('Неизвестный macOS runner');
  const builds = [
    {
      label: 'Windows x64',
      os: 'windows-latest',
      args: '--bundles nsis,msi',
      rust_target: '',
      platform: 'windows-x86_64'
    },
    {
      label: 'Linux x64',
      os: 'ubuntu-22.04',
      args: '--bundles appimage',
      rust_target: '',
      platform: 'linux-x86_64'
    },
    {
      label: 'macOS Apple Silicon',
      os: macosRunner,
      args: '--target aarch64-apple-darwin --bundles app,dmg',
      rust_target: 'aarch64-apple-darwin',
      platform: 'darwin-aarch64'
    },
    {
      label: 'macOS Intel',
      os: 'macos-15-intel',
      args: '--target x86_64-apple-darwin --bundles app,dmg',
      rust_target: 'x86_64-apple-darwin',
      platform: 'darwin-x86_64'
    }
  ];
  return {
    include:
      scope === 'linux'
        ? builds.filter(build => build.platform === 'linux-x86_64')
        : scope === 'windows-macos'
          ? builds.filter(build => build.platform !== 'linux-x86_64')
          : builds
  };
};

export const desktopReleaseTargets = (scope = 'all') =>
  desktopBuildMatrix(scope).include.map(build => build.platform);

export const desktopFeedTag = (channel, scope = 'all') => {
  desktopReleaseScope(scope);
  if (!['stable', 'beta'].includes(channel))
    throw new Error('Неизвестный канал обновлений');
  return `desktop-${scope === 'linux' ? 'linux-' : ''}${channel}`;
};
