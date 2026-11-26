<script setup lang="ts">
import '@fontsource/barlow-condensed/600.css';
import '@fontsource-variable/inter/index.css';
import {nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch} from 'vue';

import {pendingConfirm, settleConfirm} from '../confirm.ts';

const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

watch(pendingConfirm, async (pending) => {
    if (pending) {
        await nextTick();
        confirmButton.value?.focus();
    }
});

function onKey(event: KeyboardEvent) {
    if (pendingConfirm.value && event.key === 'Escape') {
        settleConfirm(false);
    }
}
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
    <Transition name="confirm">
        <div v-if="pendingConfirm" class="confirm-mask" @click.self="settleConfirm(false)">
            <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-content">
                <div class="confirm-head">
                    <i class="fa" :class="pendingConfirm.destructive ? 'fa-times-circle danger' : 'fa-exclamation-circle warning'"></i>
                    <h3 id="confirm-title">{{ pendingConfirm.title }}</h3>
                    <button type="button" class="close" aria-label="Close" @click="settleConfirm(false)">
                        <i class="fa fa-times"></i>
                    </button>
                </div>
                <p id="confirm-content">{{ pendingConfirm.content }}</p>
                <div class="confirm-actions">
                    <button type="button" class="button" @click="settleConfirm(false)">
                        {{ pendingConfirm.cancelText ?? 'Cancel' }}
                    </button>
                    <button ref="confirmButton" type="button" class="button"
                            :class="pendingConfirm.destructive ? 'danger' : 'primary'" @click="settleConfirm(true)">
                        {{ pendingConfirm.confirmText ?? 'Confirm' }}
                    </button>
                </div>
            </div>
        </div>
    </Transition>
</template>

<style scoped>
.confirm-mask {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    background: rgba(0, 0, 0, 0.45);
}

.confirm {
    box-sizing: border-box;
    width: min(446px, calc(100vw - 32px));
    padding: 18px 20px;
    font-family: 'Inter Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    font-size: 14px;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.35);
}

.confirm-head {
    display: flex;
    align-items: center;
    gap: 10px;
}

.confirm-head .fa {
    font-size: 20px;
}

.confirm-head .danger {
    color: var(--danger);
}

.confirm-head .warning {
    color: #f0ad4e;
}

h3 {
    flex: 1;
    margin: 0;
    font-family: 'Barlow Condensed', 'Helvetica Neue', Arial, sans-serif;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 0.02em;
}

.close {
    padding: 2px 6px;
    color: var(--muted);
    background: transparent;
    border: 0;
    border-radius: 4px;
    cursor: pointer;
}

.close:hover {
    color: var(--text);
    background: var(--surface-2);
}

p {
    margin: 12px 0 18px;
    line-height: 1.5;
}

.confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
}

.button {
    padding: 5px 14px;
    color: var(--text);
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 4px;
    cursor: pointer;
}

.button:hover {
    background: var(--surface-2);
}

.button.danger {
    color: #ffffff;
    background: var(--danger);
    border-color: transparent;
}

.button.primary {
    color: #ffffff;
    background: var(--accent);
    border-color: transparent;
}

.button.danger:hover,
.button.primary:hover {
    filter: brightness(1.1);
}

.confirm-enter-active,
.confirm-leave-active {
    transition: opacity 0.15s;
}

.confirm-enter-from,
.confirm-leave-to {
    opacity: 0;
}
</style>
