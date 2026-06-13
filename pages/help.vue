<!-- eslint-disable vue/no-v-html -- local committed Markdown is rendered through utils/markdownRenderer escaping -->
<template>
  <div class="help-page">
    <header class="help-header">
      <UIButton
        :size="UI_SIZE.XS"
        :variant="UI_VARIANT.SECONDARY"
        class="ui-icon-control"
        title="Назад"
        @click="goBack"
      >
        <template #icon>
          <LucideArrowLeft />
        </template>
      </UIButton>

      <div class="help-title">
        <span>Trading Guide</span>
        <small>features, indicators, sell plan</small>
      </div>

      <UIButton
        :size="UI_SIZE.XS"
        :variant="UI_VARIANT.GHOST"
        title="Наверх"
        class="ui-icon-control"
        @click="scrollToTop"
      >
        <template #icon>
          <LucideArrowUp />
        </template>
      </UIButton>
    </header>

    <nav class="help-toc custom-scrollbar" aria-label="Guide sections">
      <button
        v-for="heading in tocHeadings"
        :key="heading.id"
        type="button"
        @click="scrollToSection(heading.id)"
      >
        {{ heading.text }}
      </button>
    </nav>

    <main ref="contentRef" class="help-content custom-scrollbar">
      <article class="help-markdown" v-html="renderedGuide.html" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import guideMarkdown from '~/docs/strategy-guide.md?raw';
import { renderMarkdown } from '~/utils/markdownRenderer';
import { UI_SIZE, UI_VARIANT } from '~/types/ui';

const router = useRouter();
const contentRef = ref<HTMLElement | null>(null);
const renderedGuide = computed(() => renderMarkdown(guideMarkdown));
const tocHeadings = computed(() => renderedGuide.value.headings.filter(heading => heading.level === 2));

const goBack = () => {
  if (window.history.length > 1) {
    router.back();
    return;
  }

  router.push('/');
};

const scrollToTop = () => {
  contentRef.value?.scrollTo({ top: 0, behavior: 'smooth' });
};

const scrollToSection = (id: string) => {
  const target = document.getElementById(id);
  if (!target) return;

  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
</script>

<style scoped>
.help-page {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--ui-gap);
  overflow: hidden;
  user-select: text;
}

.help-header {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--ui-gap);
}

.help-title {
  min-width: 0;
}

.help-title span,
.help-title small {
  display: block;
  overflow: hidden;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.help-title span {
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 900;
  text-transform: uppercase;
}

.help-title small {
  margin-top: 2px;
  color: var(--color-text-muted);
  font-size: 9px;
  font-weight: 700;
}

.help-toc {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 1px;
}

.help-toc button {
  flex: 0 0 auto;
  max-width: 150px;
  overflow: hidden;
  padding: 5px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  background: var(--color-bg-surface);
  color: var(--color-text-dim);
  cursor: pointer;
  font-size: 8px;
  font-weight: 900;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.help-toc button:hover {
  border-color: var(--color-brand-blue);
  color: var(--color-text-primary);
}

.help-content {
  min-height: 0;
  overflow-y: auto;
  padding-right: 3px;
}

.help-markdown {
  padding: 10px 10px 18px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 10px;
  background: var(--color-bg-surface);
}

.help-markdown :deep(h1),
.help-markdown :deep(h2),
.help-markdown :deep(h3) {
  color: var(--color-text-primary);
  font-weight: 900;
  letter-spacing: 0;
  scroll-margin-top: 10px;
}

.help-markdown :deep(h1) {
  margin-bottom: 8px;
  font-size: 18px;
  line-height: 1.1;
}

.help-markdown :deep(h2) {
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border-subtle);
  font-size: 14px;
  line-height: 1.2;
}

.help-markdown :deep(h3) {
  margin-top: 14px;
  font-size: 11px;
  line-height: 1.25;
  text-transform: uppercase;
}

.help-markdown :deep(p),
.help-markdown :deep(li),
.help-markdown :deep(blockquote) {
  color: var(--color-text-dim);
  font-size: 11px;
  line-height: 1.55;
}

.help-markdown :deep(p) {
  margin-top: 8px;
}

.help-markdown :deep(ul),
.help-markdown :deep(ol) {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 8px;
  padding-left: 16px;
}

.help-markdown :deep(ul) {
  list-style: disc;
}

.help-markdown :deep(ol) {
  list-style: decimal;
}

.help-markdown :deep(code) {
  padding: 1px 4px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 4px;
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
}

.help-markdown :deep(a) {
  color: var(--color-brand-blue);
  text-decoration: none;
}

.help-markdown :deep(a:hover) {
  text-decoration: underline;
}

.help-markdown :deep(blockquote) {
  margin-top: 10px;
  padding: 8px;
  border-left: 2px solid var(--color-brand-blue);
  border-radius: 6px;
  background: var(--color-bg-base);
}

.help-markdown :deep(figure) {
  margin-top: 12px;
  overflow: hidden;
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-bg-base);
}

.help-markdown :deep(img) {
  display: block;
  width: 100%;
  height: auto;
}

.help-markdown :deep(figcaption) {
  padding: 6px 8px;
  border-top: 1px solid var(--color-border-subtle);
  color: var(--color-text-muted);
  font-size: 9px;
  font-weight: 800;
  line-height: 1.25;
  text-transform: uppercase;
}
</style>
