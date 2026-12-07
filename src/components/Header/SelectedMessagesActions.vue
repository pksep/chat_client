<template>
  <div
    class="selected-messages-content"
    :data-testid="`${props.dataTestid}-SelectedMessages-Container`"
  >
    <Button
      class="selected-messages-content__action selected-messages-content__action--danger"
      aria-label="Удалить"
      :style="{ visibility: props.canDelete ? 'visible' : 'hidden' }"
      :type="ButtonTypeEnum.outline"
      :size="SizesEnum.small"
      :data-testid="`${props.dataTestid}-SelectedMessages-DeleteButton`"
      @click="emit('delete')"
    >
      <Icon :name="IconNameEnum.deleteSmall" :width="16" :height="16" />
      <span class="selected-messages-content__action__title">Удалить</span>
    </Button>

    <div
      class="selected-messages-content__title"
      :data-testid="`${props.dataTestid}-SelectedMessages-Title`"
    >
      Выбрано {{ props.count }} сообщения
    </div>

    <Button
      class="selected-messages-content__action"
      aria-label="Переслать"
      :type="ButtonTypeEnum.outline"
      :size="SizesEnum.small"
      :data-testid="`${props.dataTestid}-SelectedMessages-ForwardButton`"
      @click="emit('forward')"
    >
      <ForwardIcon :width="16" :height="16" />
      <span class="selected-messages-content__action__title">Переслать</span>
    </Button>
  </div>
</template>

<script setup lang="ts">
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';
import ForwardIcon from '../UI/ForwardIcon.vue';

const props = defineProps<{
  count: number;
  canDelete: boolean;
  dataTestid: string;
}>();

const emit = defineEmits<{
  delete: [];
  forward: [];
}>();
</script>
