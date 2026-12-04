import { find } from 'linkifyjs';
import { isGroupCallInviteUrl } from './groupCallInviteUrl';
import {
  getLinkPreviewVideo,
  readLinkPreviewVideo,
  type LinkPreviewVideo
} from './link-preview-video';
import { parseMessageEx } from './messageReplyQuote';

export interface MessageLinkPreview {
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  image?: string;
  wideImage?: string;
  video?: LinkPreviewVideo;
}

const webUrl = (value: string): URL | undefined => {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  } catch {
    return undefined;
  }
};

export const getVideoLinkPreview = (
  url: string
): MessageLinkPreview | undefined => {
  const video = getLinkPreviewVideo(url);
  if (video)
    return {
      url,
      siteName: video.provider || new URL(url).hostname
    };
};

const findWebLinks = (value: string) => find(value, 'url');

const hasLinkLabel = (label: string | null) =>
  Boolean(label?.replace(/[\s\p{Cf}]/gu, ''));

export const createMessageLink = (url: URL, label: string) => {
  const anchor = document.createElement('a');
  anchor.href = url.href;
  anchor.textContent = label;
  anchor.className = 'link';
  if (!isGroupCallInviteUrl(url)) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
  return anchor;
};

export const restoreMessageLinkLabel = (anchor: HTMLAnchorElement) => {
  if (hasLinkLabel(anchor.textContent)) return;
  const href = anchor.getAttribute('href') || '';
  if (webUrl(href)) anchor.textContent = href;
};

export const getClipboardWebLink = (
  text: string,
  html: string
): { url: URL; label: string } | undefined => {
  const label = text.trim();
  const url = !/\s/.test(label) && webUrl(label);
  if (url) return { url, label };
  if (hasLinkLabel(text) || !html) return;

  const template = document.createElement('template');
  template.innerHTML = html;
  const anchors = template.content.querySelectorAll('a[href]');
  if (anchors.length !== 1 || hasLinkLabel(template.content.textContent))
    return;
  const href = anchors[0].getAttribute('href') || '';
  const hrefUrl = webUrl(href);
  if (hrefUrl) return { url: hrefUrl, label: href };
};

const isLinkifiableText = (node: Node) =>
  !node.parentElement?.closest('a, code, pre, script, style, [data-span]');

export const linkifyMessageText = (content: DocumentFragment) => {
  content.querySelectorAll('a[href]').forEach(restoreMessageLinkLabel);
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (isLinkifiableText(node)) nodes.push(node as Text);
  }

  for (const node of nodes) {
    const links = findWebLinks(node.data);
    if (!links.length) continue;
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (const link of links) {
      const url = webUrl(link.href);
      if (!url) continue;
      fragment.append(
        node.data.slice(start, link.start),
        createMessageLink(url, link.value)
      );
      start = link.end;
    }
    if (start) {
      fragment.append(node.data.slice(start));
      node.replaceWith(fragment);
    }
  }
};

export const getMessageWebLinks = (html?: string | null): Set<string> => {
  const urls = new Set<string>();
  if (!html) return urls;
  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(
    template.content,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const values =
      node instanceof HTMLAnchorElement && !node.closest('code, pre')
        ? [node.getAttribute('href') || '']
        : node instanceof Text && isLinkifiableText(node)
          ? findWebLinks(node.data).map(link => link.href)
          : [];
    for (const value of values) {
      const url = webUrl(value);
      if (url) urls.add(url.href);
    }
  }
  return urls;
};

const readPreviewImage = (value: unknown) =>
  typeof value === 'string' &&
  value.length <= 6000 &&
  /^UklGR[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : undefined;

export const readMessageLinkPreview = (value: unknown) => {
  if (!value || typeof value !== 'object') return;
  const { url, title, description, siteName, image, wideImage, video } =
    value as Partial<MessageLinkPreview>;
  if (typeof url !== 'string' || url.length > 2048) return;
  const parsedUrl = webUrl(url);
  if (!parsedUrl || parsedUrl.username || parsedUrl.password) return;
  const result: MessageLinkPreview = {
    url: parsedUrl.href,
    title: typeof title === 'string' ? title.trim().slice(0, 240) : undefined,
    description:
      typeof description === 'string'
        ? description.trim().slice(0, 480)
        : undefined,
    siteName:
      typeof siteName === 'string' ? siteName.trim().slice(0, 120) : undefined,
    image: readPreviewImage(image),
    wideImage: readPreviewImage(wideImage),
    video: readLinkPreviewVideo(video)
  };
  if (
    result.title ||
    result.description ||
    result.image ||
    result.wideImage ||
    result.video ||
    getLinkPreviewVideo(result.url)
  )
    return result;
};

export const getMessageLinkPreview = (ex: unknown, html?: string | null) => {
  const preview = readMessageLinkPreview(parseMessageEx(ex).linkPreview);
  if (preview && getMessageWebLinks(html).has(preview.url)) return preview;
};
