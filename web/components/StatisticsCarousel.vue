<script setup lang="ts">
import {nextTick, onMounted, reactive, ref, useTemplateRef} from 'vue';

import type {PeriodName, StatisticsResponse, StatisticsRow} from '../../src/shared/api.ts';
import {fetchJson} from '../api.ts';
import dayjs from '../dates.ts';
import StatisticsChart from './StatisticsChart.vue';

const props = defineProps<{steamId: string}>();

interface Slide {
    period: PeriodName;
    title: string;
    label: (date: dayjs.Dayjs) => string;
    current: () => string;
    labels: string[] | null;
    rows: StatisticsRow[] | null;
}

const slides = ref<Slide[]>([
    {
        period: 'monthly', title: 'Monthly Statistics',
        label: (date) => date.format('MMMM YY'),
        current: () => `Current (${dayjs().format('MMMM YY')})`,
        labels: null, rows: null,
    },
    {
        period: 'weekly', title: 'Weekly Statistics',
        label: (date) => `Week ${date.isoWeek()}`,
        current: () => 'Current',
        labels: null, rows: null,
    },
    {
        period: 'yearly', title: 'Yearly Statistics',
        label: (date) => date.format('YYYY'),
        current: () => `Current (${dayjs().format('YYYY')})`,
        labels: null, rows: null,
    },
]);

// charts want oldest first, ending with the running period
async function load(slide: Slide) {
    const {current, history} = await fetchJson<StatisticsResponse>(`/api/users/${props.steamId}/statistics/${slide.period}`);
    const past = [...history].reverse();
    slide.labels = [...past.map((row) => slide.label(dayjs.utc(row.statistics_date))), slide.current()];
    slide.rows = [...past, current];
}

onMounted(() => slides.value.forEach(load));

// Bootstrap 3 carousel slide animation, driven by the same classes its jQuery plugin uses
const TRANSITION_MS = 600;
const inner = useTemplateRef<HTMLElement>('inner');
const state = reactive<{active: number; incoming: number | null; type: 'next' | 'prev'; sliding: boolean}>({
    active: 0, incoming: null, type: 'next', sliding: false,
});

async function slide(type: 'next' | 'prev') {
    if (state.incoming !== null) {
        return;
    }
    const count = slides.value.length;
    state.type = type;
    state.incoming = (state.active + (type === 'next' ? 1 : -1) + count) % count;
    await nextTick();
    void inner.value?.offsetWidth; // reflow so the incoming slide starts from its offset position
    state.sliding = true;
    setTimeout(() => {
        state.active = state.incoming!;
        state.incoming = null;
        state.sliding = false;
    }, TRANSITION_MS);
}

function itemClass(index: number) {
    const direction = state.sliding ? (state.type === 'next' ? 'left' : 'right') : null;
    if (index === state.active) {
        return ['active', direction];
    }
    if (index === state.incoming) {
        return [state.type, direction];
    }
    return [];
}
</script>

<template>
    <div class="carousel slide">
        <div ref="inner" class="carousel-inner">
            <div v-for="(slide, index) in slides" :key="slide.period" class="item" :class="itemClass(index)">
                <StatisticsChart v-if="slide.rows && slide.labels" :title="slide.title" :labels="slide.labels" :rows="slide.rows"/>
            </div>
        </div>
        <a class="left carousel-control" @click="slide('prev')">
            <span class="glyphicon glyphicon-chevron-left"></span>
        </a>
        <a class="right carousel-control" @click="slide('next')">
            <span class="glyphicon glyphicon-chevron-right"></span>
        </a>
    </div>
</template>
