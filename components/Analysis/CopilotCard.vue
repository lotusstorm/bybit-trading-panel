<template>
  <UICard title="AI Copilot" :class="{ 'ring-1 ring-brand-blue/30': messages.length > 0 }">
    <template #icon>
      <LucideBot class="w-3.5 h-3.5 text-brand-blue" />
    </template>

    <template #extra>
      <button class="ai-health-pill" :class="healthClass" :title="healthTooltip" @click="emit('check-health')">
        <span />
        {{ healthLabel }}
      </button>
    </template>

    <div class="copilot-panel">
      <div class="copilot-quick-row">
        <button
          v-for="quickPrompt in quickPrompts"
          :key="quickPrompt.label"
          type="button"
          @click="emit('quick-prompt', quickPrompt.text)">
          {{ quickPrompt.label }}
        </button>
      </div>

      <div v-if="messages.length > 0" class="copilot-messages custom-scrollbar">
        <div
          v-for="message in messages"
          :key="message.id"
          class="copilot-message"
          :class="message.role">
          <strong>{{ message.role === 'user' ? 'You' : 'Copilot' }}</strong>
          <p>{{ message.text }}</p>
          <div v-if="message.risk || message.actions.length > 0" class="copilot-actions">
            <span v-if="message.risk">{{ message.risk }}</span>
            <span v-for="action in message.actions" :key="action">{{ action }}</span>
          </div>
        </div>
      </div>

      <div v-else class="copilot-empty">
        Ask about grid risk, missing virtual sell plans, sell delay, or what to do with the current basket.
      </div>

      <div class="copilot-input-row">
        <textarea
          :value="prompt"
          rows="2"
          placeholder="Ask about current pair, grid, sell delay, risk..."
          @input="updatePrompt"
          @keydown.meta.enter.prevent="emit('ask')"
          @keydown.ctrl.enter.prevent="emit('ask')" />
        <UIButton
          :variant="UI_VARIANT.PRIMARY"
          :size="UI_SIZE.SM"
          :loading="loading"
          :disabled="!prompt.trim() || loading"
          @click="emit('ask')">
          Ask
        </UIButton>
      </div>
    </div>
  </UICard>
</template>

<script setup lang="ts">
import { UI_SIZE, UI_VARIANT } from '~/types/ui';
import type { CopilotMessage } from '~/types/analysis';

interface QuickPrompt {
  label: string;
  text: string;
}

defineProps<{
  prompt: string;
  messages: CopilotMessage[];
  quickPrompts: QuickPrompt[];
  loading: boolean;
  healthLabel: string;
  healthClass: string;
  healthTooltip: string;
}>();

const emit = defineEmits<{
  (event: 'update:prompt' | 'quick-prompt', value: string): void;
  (event: 'ask' | 'check-health'): void;
}>();

const updatePrompt = (event: Event) => {
  const target = event.target as HTMLTextAreaElement | null;
  emit('update:prompt', target?.value ?? '');
};
</script>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 4px;
}

.ai-health-pill {
  display: inline-flex;
  align-items: center;
  max-width: 150px;
  gap: 5px;
  padding: 4px 7px;
  overflow: hidden;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  color: var(--color-text-muted);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.ai-health-pill span {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--color-text-muted);
}

.ai-health-pill.ready {
  color: var(--color-brand-green);
  border-color: color-mix(in srgb, var(--color-brand-green) 35%, transparent);
}

.ai-health-pill.ready span {
  background: var(--color-brand-green);
}

.ai-health-pill.checking {
  color: var(--color-brand-blue);
  border-color: color-mix(in srgb, var(--color-brand-blue) 35%, transparent);
}

.ai-health-pill.checking span {
  background: var(--color-brand-blue);
}

.ai-health-pill.error {
  color: var(--color-brand-red);
  border-color: color-mix(in srgb, var(--color-brand-red) 35%, transparent);
}

.ai-health-pill.error span {
  background: var(--color-brand-red);
}

.copilot-panel {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
}

.copilot-quick-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(58px, 1fr));
  gap: 4px;
}

.copilot-quick-row button {
  height: 24px;
  overflow: hidden;
  padding: 0 6px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 7px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.copilot-quick-row button:hover {
  color: var(--color-text-primary);
  border-color: var(--color-brand-blue);
}

.copilot-messages {
  display: flex;
  max-height: 260px;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  padding-right: 2px;
}

.copilot-message {
  min-width: 0;
  padding: 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
}

.copilot-message.assistant {
  border-color: color-mix(in srgb, var(--color-brand-blue) 28%, var(--color-border-subtle));
}

.copilot-message strong {
  display: block;
  margin-bottom: 4px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-transform: uppercase;
}

.copilot-message p {
  color: var(--color-text-primary);
  font-size: 10px;
  line-height: 1.35;
}

.copilot-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.copilot-actions span {
  max-width: 100%;
  overflow: hidden;
  padding: 3px 5px;
  background: var(--color-bg-surface);
  border-radius: 999px;
  color: var(--color-text-muted);
  font-size: 8px;
  font-weight: 800;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copilot-empty {
  padding: 12px 8px;
  background: var(--color-bg-base);
  border: 1px dashed var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-muted);
  font-size: 10px;
  line-height: 1.35;
  text-align: center;
}

.copilot-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: stretch;
}

.copilot-input-row textarea {
  min-width: 0;
  max-height: 74px;
  padding: 7px 8px;
  resize: vertical;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.3;
  outline: none;
}

.copilot-input-row textarea::placeholder {
  color: var(--color-text-muted);
}
</style>
