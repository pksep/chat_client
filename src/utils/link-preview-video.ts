export interface LinkPreviewVideo {
  kind: 'file' | 'hls' | 'embed';
  url: string;
}

interface LinkPreviewPlayback extends LinkPreviewVideo {
  provider?: string;
  showPlayerWithoutCover?: boolean;
}

const publicMediaUrl = (value: string, allowHttp = false) => {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, '');
    if (
      url.href.length <= 2048 &&
      (url.protocol === 'https:' || (allowHttp && url.protocol === 'http:')) &&
      !url.port &&
      !url.username &&
      !url.password &&
      host.includes('.') &&
      !/^[\d.]+$/.test(host) &&
      !/\.(?:localhost|local|internal)$/i.test(host)
    )
      return url;
  } catch {
    return undefined;
  }
};

const VK_VIDEO_HOSTS = new Set([
  'vkvideo.ru',
  'www.vkvideo.ru',
  'vk.com',
  'www.vk.com',
  'm.vk.com'
]);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'www.youtube-nocookie.com',
  'youtu.be'
]);

const providerVideo = (
  provider: string,
  url: string,
  showPlayerWithoutCover = false
) => ({ kind: 'embed' as const, url, provider, showPlayerWithoutCover });

const getKnownPlayer = (url: URL) => {
  const { hostname, pathname, searchParams } = url;
  if (VK_VIDEO_HOSTS.has(hostname)) {
    const match = /^\/video(-?\d{1,20})_(\d{1,20})\/?$/.exec(pathname);
    const owner =
      match?.[1] ??
      (pathname === '/video_ext.php' ? searchParams.get('oid') : null);
    const id =
      match?.[2] ??
      (pathname === '/video_ext.php' ? searchParams.get('id') : null);
    if (owner && id && /^-?\d{1,20}$/.test(owner) && /^\d{1,20}$/.test(id)) {
      const embed = new URL('https://vkvideo.ru/video_ext.php');
      embed.searchParams.set('oid', owner);
      embed.searchParams.set('id', id);
      const hash = searchParams.get('hash');
      if (hash) embed.searchParams.set('hash', hash);
      return providerVideo('VK Видео', embed.href, true);
    }
  }

  if (YOUTUBE_HOSTS.has(hostname)) {
    const id =
      pathname === '/watch' && hostname !== 'youtu.be'
        ? searchParams.get('v')
        : /^(?:\/(?:shorts|embed|live))?\/([\w-]{11})\/?$/.exec(pathname)?.[1];
    if (id && /^[\w-]{11}$/.test(id))
      return providerVideo(
        'YouTube',
        `https://www.youtube-nocookie.com/embed/${id}`
      );
  }

  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(hostname)) {
    const match =
      /^\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d{1,20})(?:\/([\da-f]+))?\/?$/i.exec(
        pathname
      );
    if (match) {
      const embed = new URL(`https://player.vimeo.com/video/${match[1]}`);
      const hash = searchParams.get('h') ?? match[2];
      if (hash) embed.searchParams.set('h', hash);
      return providerVideo('Vimeo', embed.href);
    }
  }

  if (['rutube.ru', 'www.rutube.ru'].includes(hostname)) {
    const match = /^\/(?:video|play\/embed)\/([a-f0-9]{32})\/?$/i.exec(
      pathname
    );
    if (match) {
      const embed = new URL(`https://rutube.ru/play/embed/${match[1]}`);
      const access = searchParams.get('p');
      if (access) embed.searchParams.set('p', access);
      return providerVideo('Rutube', embed.href);
    }
  }

  if (['dailymotion.com', 'www.dailymotion.com', 'dai.ly'].includes(hostname)) {
    const match =
      /^\/(?:embed\/video\/|video\/)?(x[a-z0-9]{5,15})(?:_[^/]*)?\/?$/i.exec(
        pathname
      );
    if (match)
      return providerVideo(
        'Dailymotion',
        `https://www.dailymotion.com/embed/video/${match[1]}`
      );
  }
};

export const readLinkPreviewVideo = (value: unknown) => {
  if (!value || typeof value !== 'object') return;
  const { kind, url } = value as Partial<LinkPreviewVideo>;
  if (
    typeof url !== 'string' ||
    (kind !== 'file' && kind !== 'hls' && kind !== 'embed')
  )
    return;
  const parsedUrl = publicMediaUrl(url);
  if (parsedUrl) return { kind, url: parsedUrl.href };
};

export const getLinkPreviewVideo = (
  value: string,
  metadata?: LinkPreviewVideo
): LinkPreviewPlayback | undefined => {
  const url = publicMediaUrl(value, true);
  if (!url) return;
  const known = getKnownPlayer(url);
  if (known) return known;
  if (metadata) {
    const source = publicMediaUrl(metadata.url);
    if (source) {
      if (metadata.kind === 'embed') return getKnownPlayer(source) ?? metadata;
      return metadata;
    }
  }
  if (url.protocol !== 'https:') return;
  if (/\.m3u8$/i.test(url.pathname))
    return { kind: 'hls' as const, url: url.href };
  if (/\.(?:mp4|webm|ogv|mov|m4v)$/i.test(url.pathname))
    return { kind: 'file' as const, url: url.href };
};
