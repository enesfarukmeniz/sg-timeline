<script setup lang="ts">
import type {StatusSource} from '../../src/shared/api.ts';
import type {StatusSourceOption} from '../status-sources.ts';

defineProps<{
    options: (StatusSourceOption & {note?: {text: string; found: boolean}})[];
    modelValue: StatusSource;
    disabled?: boolean;
    labelledby: string;
}>();
const emit = defineEmits<{'update:modelValue': [StatusSource]}>();
</script>

<template>
    <div class="choices" role="radiogroup" :aria-labelledby="labelledby">
        <label v-for="option in options" :key="option.value" class="choice" :class="{on: modelValue === option.value}">
            <input type="radio" name="status-source" :value="option.value" :disabled="disabled"
                   :checked="modelValue === option.value" @change="emit('update:modelValue', option.value)">
            <span>
                <span class="what">{{ option.label }}</span>
                <span v-if="option.note" class="note" :class="{found: option.note.found}">
                    <i class="fa" :class="option.note.found ? 'fa-check' : 'fa-minus'"></i> {{ option.note.text }}
                </span>
                <span class="explain">{{ option.explain }}</span>
            </span>
        </label>
    </div>
</template>

<style scoped>
.choices {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.choice {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0;
    padding: 8px 10px;
    font-weight: 400;
    border: 1px solid var(--border);
    border-radius: 6px;
    cursor: pointer;
}

.choice.on {
    border-color: var(--accent);
    background: var(--surface-2);
}

.choice input {
    margin-top: 3px;
    accent-color: var(--accent);
}

.what {
    font-weight: 600;
}

.note {
    margin-left: 8px;
    font-size: 12px;
    color: var(--muted);
}

.note.found {
    color: var(--success);
}

.explain {
    display: block;
    margin-top: 2px;
    font-size: 13px;
    color: var(--muted);
}
</style>
