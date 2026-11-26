import {shallowRef} from 'vue';

import type {UserProfile} from '../src/api-types.ts';

// The profile the page shows, so the header can show whose timeline it is.
export const currentProfile = shallowRef<UserProfile | null>(null);
