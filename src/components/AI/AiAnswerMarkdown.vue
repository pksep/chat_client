<template>
  <div
    v-if="body.nodes"
    ref="markdown"
    :class="{ 'ai-assistant__markdown--fresh': reveal && content }"
    v-emoji
    class="message-content__html ai-assistant__markdown"
    @click="openProjectFile"
  >
    <MarkdownNodes />
  </div>
  <div
    v-else
    v-emoji
    class="message-content__html ai-assistant__markdown"
    v-html="body.html"
    @click="openProjectFile"
  />
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, watch, type VNodeChild } from 'vue';
import { renderAiMarkdown } from '../../utils/renderAiMarkdown';
import { linkAgentProjectFiles } from '../../utils/linkAgentProjectFiles';
import type { AgentProjectFile } from '../../types/messages';
import { openErpCard } from '../../services/aiErpCard';
import { chatMessageSource } from '../../utils/chat-message-link';
import { openForwardOrigin } from '../../composables/useAiForwardDraft';
import { revealAgentFile } from '../../services/desktop-agent-output';
import AiCodeBlock from './AiCodeBlock.vue';

const props = defineProps<{
  content: string;
  files?: AgentProjectFile[];
  reveal?: 'gradual' | 'instant';
  streaming?: boolean;
}>();

const emit = defineEmits<{ layout: [] }>();
const markdown = ref<HTMLDivElement>();
const shown = ref(0);
const arrival = 'ai-assistant__arrival';
const wordLimit = 180;

type RenderPart = (visible: number) => VNodeChild;

// Разбираем только полученный от сервера текст. При анимации меняется видимая часть уже безопасной разметки.
const body = computed(() => {
  // Пока адрес в конце ответа ещё приходит, не показываем незаконченный URL.
  const text = props.streaming
    ? props.content.replace(
        /\[([^[\]\n]{1,512})\]\(https?:\/\/[^)\s]*$/iu,
        '$1'
      )
    : props.content;
  const { html, snippets } = renderAiMarkdown(text);
  const linked = linkAgentProjectFiles(html, props.files ?? []);
  const animate = props.reveal === 'gradual';
  // В уже видимом фрагменте нельзя заменять все узлы через v-html.
  // При получении следующей части это сбросит выделение даже без анимации.
  const keepWords = !!props.reveal;
  if (!keepWords && !snippets.length) return { html: linked, count: 0 };

  const template = document.createElement('template');
  template.innerHTML = linked;
  let index = 0;
  let count = 0;

  function renderNode(node: Node): RenderPart {
    const start = count;

    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      if (!keepWords || !value.trim()) return () => value;

      // В длинном ответе переходим к абзацам, чтобы не создавать тысячи элементов.
      const words: VNodeChild[] = [];
      for (const part of value.matchAll(/\s+|\S+\s*/gu)) {
        const rest = count >= wordLimit;
        words.push(
          h(
            'span',
            { class: animate ? arrival : undefined },
            rest ? value.slice(part.index) : part[0]
          )
        );
        count++;
        if (rest) break;
      }

      if (!animate) return () => words;

      return visible =>
        visible > start ? words.slice(0, visible - start) : null;
    }

    if (!(node instanceof HTMLElement)) return () => null;

    // Ссылка, таблица или блок кода появляются целиком вместе со своими действиями.
    if (node.tagName === 'PRE') {
      const snippet = snippets[index++];
      if (animate) count++;

      return visible =>
        !animate || visible > start
          ? h(AiCodeBlock, { ...snippet, class: animate ? arrival : undefined })
          : null;
    }

    const attrs = Object.fromEntries(
      Array.from(node.attributes, attr => [attr.name, attr.value])
    );
    if (
      !node.querySelector('pre') &&
      (!keepWords ||
        count >= wordLimit ||
        node.matches('a, code, table, hr, img, br'))
    ) {
      if (animate) count++;

      return visible =>
        !animate || visible > start
          ? h(node.localName, {
              ...attrs,
              class: [attrs.class, animate && arrival],
              innerHTML: node.innerHTML
            })
          : null;
    }

    const children = Array.from(node.childNodes, renderNode);

    return visible =>
      !animate || visible > start
        ? h(
            node.localName,
            attrs,
            children.map(render => render(visible))
          )
        : null;
  }

  const nodes = Array.from(template.content.childNodes, renderNode);

  const preview =
    animate &&
    count > 1 &&
    count <= wordLimit &&
    !snippets.length &&
    !template.content.querySelector('table, img, video, audio')
      ? template.content
      : undefined;

  return { nodes, count: animate ? count : 0, preview };
});

const MarkdownNodes = (): VNodeChild =>
  body.value.nodes?.map(render => render(shown.value));

let frame = 0;
let lastTick = 0;
let interval = 0;

function advance(now: number): void {
  frame = 0;
  const amount = Math.floor((now - lastTick) / interval);

  if (amount > 0) {
    shown.value = Math.min(body.value.count, shown.value + amount);
    lastTick += amount * interval;
  }

  if (shown.value < body.value.count) frame = requestAnimationFrame(advance);
}

watch(
  (): number => body.value.count,
  count => {
    if (count <= shown.value) {
      cancelAnimationFrame(frame);
      frame = 0;
      shown.value = count;

      return;
    }

    // Короткие фразы выходят по словам. Большая порция догоняет поток за секунду.
    interval = Math.min(42, 1000 / (count - shown.value));
    if (frame) return;

    lastTick = performance.now();
    shown.value++;
    if (shown.value < count) frame = requestAnimationFrame(advance);
  },
  { immediate: true }
);

// В коротком чате каждая новая строка сдвигает предыдущую вверх.
// Заранее отводим место уже пришедшему тексту, пока сотрудник его выделяет.
watch(
  [markdown, (): DocumentFragment | undefined => body.value.preview],
  ([root, preview]) => {
    if (!root) return;
    if (!preview || !frame) {
      root.style.removeProperty('min-block-size');

      return;
    }
    if (props.streaming && root.style.minBlockSize) return;

    const probe = document.createElement('div');
    probe.className = `${root.className} ai-assistant__markdown--measure`;
    probe.inert = true;
    probe.style.width = `${root.getBoundingClientRect().width}px`;
    probe.append(preview.cloneNode(true));
    root.after(probe);

    try {
      root.style.minBlockSize = `${probe.getBoundingClientRect().height}px`;
    } finally {
      probe.remove();
    }
  },
  { flush: 'post' }
);

watch(
  shown,
  () => {
    if (!frame) markdown.value?.style.removeProperty('min-block-size');
    emit('layout');
  },
  { flush: 'post' }
);

onBeforeUnmount(() => cancelAnimationFrame(frame));

function openProjectFile(event: MouseEvent): void {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a')
      : null;
  const origin = chatMessageSource(link?.getAttribute('href'));

  if (origin) {
    event.preventDefault();
    event.stopPropagation();
    void openForwardOrigin(origin);

    return;
  }

  if (!link?.hasAttribute('data-agent-file')) {
    void openErpCard(event);

    return;
  }

  const file = props.files?.[Number(link.dataset.agentFile)];
  if (!file) return;
  event.preventDefault();
  event.stopPropagation();
  void revealAgentFile(file.path);
}
</script>
