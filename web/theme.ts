import {computed, ref} from 'vue';

// The theme choice: System (default), Light or Dark, remembered per browser. index.html applies
// the same choice inline before the app loads, so the first paint already has the right theme.

export type ThemePreference = 'system' | 'light' | 'dark';
export type ThemeName = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'sg-timeline.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function readPreference(): ThemePreference {
    try {
        const value = localStorage.getItem(THEME_STORAGE_KEY);
        return value === 'light' || value === 'dark' ? value : 'system';
    } catch {
        return 'system';
    }
}

const media = window.matchMedia(DARK_QUERY);
const preference = ref<ThemePreference>(readPreference());
const systemDark = ref(media.matches);
media.addEventListener('change', (event) => { systemDark.value = event.matches; });

export const themePreference = computed(() => preference.value);
export const theme = computed<ThemeName>(() =>
    preference.value === 'system' ? (systemDark.value ? 'dark' : 'light') : preference.value);

export function applyTheme() {
    document.documentElement.dataset.theme = theme.value;
}

export function setThemePreference(next: ThemePreference) {
    preference.value = next;
    try {
        if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
        else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
        // storage unavailable: the choice lasts for this page only
    }
}
