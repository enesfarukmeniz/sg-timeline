<script setup lang="ts">
import {useRoute} from 'vue-router';

import {signIn} from '../session.ts';

// a timeline to look at before signing in
const EXAMPLE_STEAM_ID = '76561198047206902';

const route = useRoute();
</script>

<template>
    <div class="container home">
        <h1>SG Timeline</h1>
        <p class="lead">Your won SteamGifts giveaways on a timeline, with weekly, monthly and yearly statistics.</p>
        <p v-if="route.query.signin === 'failed'" class="text-danger">Signing in with Steam did not work. Please try again.</p>
        <p>
            <button type="button" class="btn btn-primary btn-lg" @click="signIn('/')">
                <i class="fa fa-steam"></i> Sign in with Steam
            </button>
        </p>
        <p><RouterLink :to="`/u/${EXAMPLE_STEAM_ID}`">See an example timeline</RouterLink></p>
        <p class="text-muted small">
            Signing in only shares your public Steam ID with us. Your steamgifts account is found from it, and your
            won giveaways are read every night.
        </p>
    </div>
</template>
