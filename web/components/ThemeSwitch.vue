<script setup lang="ts">
import {setThemePreference, themePreference, type ThemePreference} from '../theme.ts';

// System / Light / Dark, available to everyone, remembered in the browser (as in steamlib)
const OPTIONS: {value: ThemePreference; label: string; icon: string}[] = [
    {value: 'system', label: 'System theme', icon: 'fa-desktop'},
    {value: 'light', label: 'Light theme', icon: 'fa-sun-o'},
    {value: 'dark', label: 'Dark theme', icon: 'fa-moon-o'},
];
</script>

<template>
    <div class="theme-switch" role="group" aria-label="Theme">
        <button v-for="option in OPTIONS" :key="option.value" type="button"
                :class="{on: themePreference === option.value}" :aria-pressed="themePreference === option.value"
                :aria-label="option.label" :title="option.label" @click="setThemePreference(option.value)">
            <i class="fa" :class="option.icon"></i>
        </button>
    </div>
</template>

<style scoped>
.theme-switch {
    display: inline-flex;
    padding: 4px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 8px;
}

button {
    display: grid;
    width: 30px;
    height: 26px;
    place-items: center;
    color: var(--muted);
    background: transparent;
    border: 0;
    border-radius: 6px;
    cursor: pointer;
}

button .fa {
    font-size: 14px;
}

button:hover {
    color: var(--text);
}

button.on {
    color: var(--text);
    background: var(--surface-3);
}
</style>
