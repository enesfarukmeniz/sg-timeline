<script setup lang="ts">
import {onBeforeUnmount, onMounted, useTemplateRef, watch} from 'vue';
import {type ChartDataset, type TooltipItem,
    BarController, BarElement, CategoryScale, Chart, Filler, Legend, LinearScale,
    LineController, LineElement, PointElement, Title, Tooltip,
} from 'chart.js';

import type {StatisticsRow} from '../../src/api-types.ts';
import {theme, type ThemeName} from '../theme.ts';

Chart.register(BarController, BarElement, CategoryScale, Filler, Legend, LinearScale,
    LineController, LineElement, PointElement, Title, Tooltip);

type Count = 'win' | 'beaten' | 'blacklisted' | 'backlog' | 'active';

// chart colors that change with the theme. The wins line is black with white points and a light
// area under it on the light page (as in the original app), white on the dark one.
// Status colors per theme: light keeps the original Bootstrap ones; dark uses the steps validated
// for the dark page (see web/styles/dark.css). Hover is a lighter step of the same hue.
interface Palette {
    text: string;
    grid: string;
    wins: string;
    winsPoint: string;
    winsFill: string | null; // area under the line, or none
    pointHover: string;
    bars: Record<'beaten' | 'blacklisted' | 'backlog' | 'active', [color: string, hover: string]>;
}

const PALETTE: Record<ThemeName, Palette> = {
    light: {
        text: '#666', grid: 'rgba(0, 0, 0, 0.1)', wins: '#000000', winsPoint: '#ffffff', winsFill: 'rgba(0, 0, 0, 0.08)', pointHover: '#ffffff',
        bars: {beaten: ['#3f903f', '#00ff00'], blacklisted: ['#d9534f', '#ff0000'], backlog: ['#2e6da4', '#0000ff'], active: ['#f0ad4e', '#ffff00']},
    },
    dark: {
        text: '#a0a6ae', grid: 'rgba(255, 255, 255, 0.08)', wins: '#eceef1', winsPoint: '#23262b', winsFill: null, pointHover: '#23262b',
        // calmer than the badges: lower chroma and lightness, still through the palette validator
        // (colorblind separation 9.2 dE); legend and tooltips carry the names
        bars: {beaten: ['#539156', '#64a867'], blacklisted: ['#a03f3c', '#b8504c'], backlog: ['#3a6aa7', '#4b7fbf'], active: ['#a67628', '#be8a36']},
    },
};


// labels and rows are oldest first
const props = defineProps<{title: string; labels: string[]; rows: StatisticsRow[]}>();

const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
let chart: Chart | undefined;

const column = (key: Count) => props.rows.map((row) => row[key] ?? 0);

function bars(label: string, key: Count, color: string, hoverColor: string, stack: string): ChartDataset<'bar'> {
    return {
        label, type: 'bar', stack, data: column(key), order: 1,
        backgroundColor: color, hoverBackgroundColor: hoverColor, borderColor: '#fff', borderWidth: 0,
    };
}

function draw() {
    chart?.destroy();
    const colors = PALETTE[theme.value];
    const totals = props.rows.map((row) => row.blacklisted + row.beaten + row.backlog + row.active);
    // headroom above the highest win count, so the line never touches the top of the chart
    const winsMax = Math.max(1, Math.ceil(Math.max(0, ...column('win')) * 1.25));

    chart = new Chart(canvas.value!, {
        type: 'bar',
        data: {
            labels: props.labels,
            datasets: [
                ({
                    // own scale on the right: wins are far fewer than games, on the bar scale they hug zero
                    label: 'Wins', type: 'line', data: column('win'), yAxisID: 'wins', order: 0,
                    borderColor: colors.wins, borderWidth: 3,
                    pointBorderColor: colors.wins, pointBackgroundColor: colors.winsPoint,
                    pointHoverBackgroundColor: colors.pointHover,
                    backgroundColor: colors.winsFill ?? colors.wins, fill: colors.winsFill !== null,
                    // smooth, but never swinging below zero or above the real values
                    tension: 0.4, cubicInterpolationMode: 'monotone',
                } satisfies ChartDataset<'line'>) as unknown as ChartDataset<'bar'>,
                bars('Beaten', 'beaten', ...colors.bars.beaten, 'Stack 0'),
                bars('Blacklisted', 'blacklisted', ...colors.bars.blacklisted, 'Stack 0'),
                bars('Backlog', 'backlog', ...colors.bars.backlog, 'Stack 1'),
                bars('Active', 'active', ...colors.bars.active, 'Stack 1'),
            ],
        },
        options: {
            responsive: true,
            interaction: {mode: 'index', intersect: false},
            color: colors.text,
            borderColor: colors.grid,
            scales: {
                x: {stacked: true, ticks: {color: colors.text}, grid: {color: colors.grid}},
                y: {stacked: true, beginAtZero: true, ticks: {color: colors.text}, grid: {color: colors.grid}},
                wins: {
                    position: 'right', beginAtZero: true, max: winsMax,
                    ticks: {color: colors.text, precision: 0},
                    grid: {drawOnChartArea: false},
                    title: {display: true, text: 'Wins', color: colors.text},
                },
            },
            plugins: {
                title: {display: true, text: props.title, font: {size: 22}, color: colors.text},
                legend: {
                    labels: {
                        color: colors.text,
                        boxWidth: 40,
                        // plain boxes without border, like the old chart
                        generateLabels: (chart) => Chart.defaults.plugins.legend.labels.generateLabels(chart)
                            .map((item) => ({...item, lineWidth: 0})),
                    },
                },
                tooltip: {
                    titleFont: {size: 14},
                    bodyFont: {weight: 'bold'},
                    multiKeyBackground: '#000',
                    bodySpacing: 6,
                    callbacks: {
                        label(context: TooltipItem<'bar'>) {
                            const value = (context.raw as number | null) ?? 0;
                            if ((context.dataset as {type?: string}).type === 'line') {
                                return `${context.dataset.label}: ${value}`;
                            }
                            const total = totals[context.dataIndex] ?? 0;
                            const percentage = total ? (100 * value / total).toFixed(1) : 0;
                            return `${context.dataset.label}: ${value} - ${percentage}%`;
                        },
                    },
                },
            },
        },
    });
}

onMounted(draw);
watch(theme, draw);
onBeforeUnmount(() => chart?.destroy());
</script>

<template>
    <div class="chart">
        <canvas ref="canvas"></canvas>
    </div>
</template>
