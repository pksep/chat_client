export const desktopReleaseScope = (value = 'all') => {
  if (!['all', 'linux', 'windows-macos'].includes(value))
    throw new Error(
      'Допустимые платформы выпуска: all, linux или windows-macos'
    );
  return value;
};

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
