import type {StatusSource} from '../src/shared/api.ts';

export interface StatusSourceOption {
    value: StatusSource;
    label: string;
    explain: string;
}

export const STATUS_SOURCE_OPTIONS: StatusSourceOption[] = [
    {value: 'steamlib', label: 'steamlib', explain: 'From your steamlib library, matched by your Steam account.'},
    {
        value: 'blaeo', label: 'BLAEO',
        explain: 'From your lists on Backlog Assassins Extraordinaire: completed and beaten count as beaten, '
            + "won't play as blacklisted, unfinished as active, never played and uncategorized as backlog.",
    },
    {value: 'none', label: "Don't sync", explain: 'Statuses stay as they are.'},
];
