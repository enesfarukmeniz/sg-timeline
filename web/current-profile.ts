import {shallowRef} from 'vue';

import type {UserProfile} from '../src/shared/api.ts';

// The profile the page shows, so the header can show whose timeline it is.
export const currentProfile = shallowRef<UserProfile | null>(null);
