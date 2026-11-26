<script setup lang="ts">
import AppHeader from './components/AppHeader.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import CookieNotice from './components/CookieNotice.vue';
</script>

<template>
    <AppHeader/>
    <div class="page-content">
        <RouterView/>
    </div>
    <ConfirmDialog/>
    <CookieNotice/>
</template>
