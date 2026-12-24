<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="year-review-dialog"
      :aria-labelledby="titleId"
      @cancel.prevent="emit('close')"
      @click.self="emit('close')"
    >
      <div class="year-review">
        <header class="year-review__header">
          <h2 :id="titleId">Год, в котором<br />мы были на связи</h2>
          <div class="year-review__year">
            <YearReviewBadge>{{ year }}</YearReviewBadge>
          </div>
          <img
            v-if="open"
            :src="robot"
            class="year-review__robot"
            alt=""
            draggable="false"
          />
        </header>

        <template v-if="summary">
          <div class="year-review__row year-review__row--totals">
            <section class="year-review__tile year-review__tile--messages">
              <div class="year-review__caption">Вы отправили</div>
              <strong>{{ messageCount }}</strong>
              <div class="year-review__caption">сообщений за год</div>
            </section>
            <section class="year-review__tile year-review__tile--reaction">
              <div class="year-review__reaction">
                {{ summary.reaction ?? '—' }}
              </div>
              <div class="year-review__caption">Ваша реакция<br />года</div>
            </section>
          </div>

          <div class="year-review__row year-review__row--contacts">
            <section
              v-for="{ label, item } in contacts"
              :key="label"
              class="year-review__tile year-review__tile--contact"
            >
              <div class="year-review__caption">{{ label }}</div>
              <div class="year-review__contact">
                <CachedAvatar
                  v-if="item"
                  class="year-review__avatar"
                  :path="item.avatar"
                  :initials="item.name"
                  aria-hidden="true"
                  is-icon
                  @dragstart.prevent
                />
                <strong :title="item?.name">{{ item?.name ?? '—' }}</strong>
              </div>
            </section>
          </div>

          <div class="year-review__row year-review__row--activity">
            <section class="year-review__tile year-review__tile--streak">
              <div class="year-review__caption">Самый длинный стрик</div>
              <strong><span aria-hidden="true">🔥</span>{{ streak }}</strong>
              <div class="year-review__caption">подряд на связи</div>
            </section>
            <section class="year-review__time">
              <div>
                <div class="year-review__time-label">Ваш час общения</div>
                <strong>{{ busiestHour }}</strong>
              </div>
              <div
                class="year-review__hours"
                role="img"
                :aria-label="hourlyDescription"
              >
                <span
                  v-for="bar in hourBars"
                  :key="bar.hour"
                  :class="{
                    'year-review__hour--peak': bar.hour === summary.busiestHour
                  }"
                  :style="{ '--bar-height': `${bar.height}px` }"
                  :title="bar.label"
                ></span>
              </div>
            </section>
          </div>
        </template>
        <div v-else class="year-review__status" role="status">
          {{ loading ? 'Загружаем итоги года…' : 'Итоги года пока недоступны' }}
        </div>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue';
import robot from '../../assets/year-review/robot.webp';
import YearReviewBadge from './YearReviewBadge.vue';
import CachedAvatar from '../UI/CachedAvatar.vue';
import { getUserById } from '../../composables/useUsers';
import { getTopicList } from '../../composables/useTopics';
import type { YearReview } from '../../services/useChatSDK/user';

const props = defineProps<{
  open: boolean;
  year: number;
  summary: YearReview | null;
  loading: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
watch(
  () => props.open,
  open => {
    const element = dialog.value;
    if (!element || element.open === open) return;
    if (open) element.showModal();
    else element.close();
  },
  { flush: 'post' }
);
const titleId = useId();
const numberFormat = new Intl.NumberFormat('ru-RU');
const daysFormat = new Intl.NumberFormat('ru-RU', {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'long'
});
const messageCount = computed(() =>
  numberFormat.format(props.summary?.messageCount ?? 0)
);
const streak = computed(() =>
  daysFormat.format(props.summary?.longestStreakDays ?? 0)
);
const contacts = computed(() => {
  const summary = props.summary;
  if (!summary) return [];
  const { frequentContact, busiestChat } = summary;
  const contact = frequentContact?.id
    ? getUserById(frequentContact.id)
    : undefined;
  const chat = busiestChat?.id
    ? getTopicList().find(topic => topic.id === busiestChat.id)
    : undefined;
  return [
    {
      label: 'Чаще всего общались',
      item: contact
        ? { name: contact.initials, avatar: contact.avatarUrl }
        : frequentContact
    },
    {
      label: 'Самый активный чат',
      item: chat ? { name: chat.name, avatar: chat.avatarUrl } : busiestChat
    }
  ];
});
const formatHour = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const localTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});
const busiestHour = computed(() => {
  const hour = props.summary?.busiestHour;
  if (hour == null) return '—';
  const date = new Date();
  // График приходит в московском времени, которое соответствует UTC+3.
  date.setUTCHours(hour - 3, 0, 0, 0);
  return localTimeFormat.format(date);
});
const hourBars = computed(() => {
  const activity = props.summary?.hourlyActivity ?? [];
  const max = Math.max(1, ...activity.map(bar => bar.messageCount));
  return activity.map(({ hour, messageCount }) => ({
    hour,
    height: messageCount ? Math.max(6, (messageCount / max) * 54) : 0,
    label: `${formatHour(hour)} МСК · ${numberFormat.format(messageCount)}`
  }));
});
const hourlyDescription = computed(() =>
  [
    'Сообщения по часам, московское время',
    ...hourBars.value.map(bar => bar.label)
  ].join('. ')
);
</script>

<style>
dialog.year-review-dialog {
  position: fixed;
  inset: 0;
  margin: auto;
  box-sizing: border-box;
  width: min(480px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  border: 0;
  border-radius: 20px;
  background: #fff;
  overflow: auto;
}

dialog.year-review-dialog::backdrop {
  background-color: rgb(28 38 53 / 40%);
}

:is([data-theme='dark'], .theme-dark) dialog.year-review-dialog::backdrop {
  background-color: rgb(14 15 22 / 65%);
}

:is([data-theme='dark'], .theme-dark) dialog.year-review-dialog {
  background: #262a38;
}

.year-review {
  --review-tile: #f2f7ff;
  --review-messages: #ecf3ff;
  --review-streak: #9cbeff;
  --review-streak-text: #fff;
  --review-accent: #77a6ff;
  --review-count: #407bff;
  --review-bars: #e1ecff;
  --review-caption: #757d8a;
  --review-snow: url('../../assets/year-review/snow-light.webp');
  position: relative;
  box-sizing: border-box;
  padding: 30px;
  color: var(--text-primary);
  background: var(--review-snow) left 16px / 480px 459px no-repeat;
  font:
    400 14px/17px 'Inter Variable',
    sans-serif;
}

:is([data-theme='dark'], .theme-dark) .year-review {
  --review-tile: #373d51;
  --review-messages: #22395b;
  --review-streak: #22395b;
  --review-streak-text: #e1ecff;
  --review-accent: #9cbeff;
  --review-count: #9cbeff;
  --review-bars: #475570;
  --review-caption: #aeb8d1;
}

.year-review__header {
  position: relative;
  display: flex;
  align-items: center;
  height: 68px;
  margin-bottom: 20px;
}

.year-review__year {
  position: absolute;
  top: -8px;
  right: -12px;
  width: 143px;
  height: 91px;
}

.year-review__header h2 {
  z-index: 1;
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 29px;
}

.year-review__robot {
  position: absolute;
  right: 107px;
  width: 85px;
  height: 85px;
  pointer-events: none;
}

.year-review__row {
  display: grid;
  gap: 10px;
}

.year-review__status {
  display: grid;
  place-items: center;
  min-height: 348px;
  color: var(--review-caption);
}

.year-review__row + .year-review__row {
  margin-top: 10px;
}

.year-review__row--totals {
  grid-template-columns: minmax(0, 277px) minmax(0, 133px);
}

.year-review__row--contacts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.year-review__row--activity {
  grid-template-columns: minmax(0, 186px) minmax(0, 1fr);
}

.year-review__tile {
  box-sizing: border-box;
  min-width: 0;
  padding: 15px;
  border-radius: 10px;
  background: var(--review-tile);
}

.year-review__caption {
  color: var(--review-caption);
}

.year-review__tile--messages,
.year-review__tile--reaction {
  display: grid;
  align-content: center;
  gap: 8px;
  height: 128px;
}

.year-review__tile--messages {
  background: var(--review-messages);
}

.year-review__tile--messages strong {
  color: var(--review-count);
  font-size: 40px;
  line-height: 44px;
}

.year-review__tile--reaction {
  justify-items: center;
  text-align: center;
}

.year-review__reaction {
  font-size: 30px;
  line-height: 40px;
}

.year-review__tile--contact {
  display: grid;
  align-content: center;
  gap: 10px;
  height: 96px;
}

.year-review__contact {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.year-review__contact .year-review__avatar {
  --size-avatar: 24px;
  flex: none;
  pointer-events: none;
}

.year-review__contact strong {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.year-review__tile--streak {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 6px;
  height: 104px;
  color: var(--review-streak-text);
  background: var(--review-streak);
  text-align: center;
}

.year-review__tile--streak .year-review__caption {
  color: inherit;
}

.year-review__tile--streak strong,
.year-review__time strong {
  font-size: 24px;
  line-height: 29px;
}

.year-review__tile--streak strong span {
  font-size: 20px;
  vertical-align: 1px;
}

.year-review__time {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding-left: 5px;
}

.year-review__time-label {
  margin-bottom: 5px;
  font-size: 12px;
  white-space: nowrap;
}

.year-review__time strong {
  color: var(--review-accent);
}

.year-review__hours {
  display: flex;
  flex: 0 1 114px;
  align-items: end;
  gap: 3px;
  min-width: 0;
  height: 54px;
}

.year-review__hours span {
  display: flex;
  align-items: flex-end;
  flex: 1;
  height: 100%;
}

.year-review__hours span::before {
  width: 100%;
  height: var(--bar-height);
  border-radius: 4px;
  background: var(--review-bars);
  content: '';
}

.year-review__hours .year-review__hour--peak::before {
  background: var(--review-accent);
}
</style>
