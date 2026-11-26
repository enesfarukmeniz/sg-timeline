import {shallowRef} from 'vue';

// A confirmation dialog like steamlib's: `await confirm({...})` resolves true on confirm and false
// on Cancel, Esc or a click outside. Rendered once by App.vue (ConfirmDialog).

export interface ConfirmOptions {
    title: string;
    content: string;
    confirmText?: string;
    cancelText?: string;
    destructive?: boolean;
}

export const pendingConfirm = shallowRef<(ConfirmOptions & {resolve: (ok: boolean) => void}) | null>(null);

export function confirm(options: ConfirmOptions): Promise<boolean> {
    pendingConfirm.value?.resolve(false);
    return new Promise((resolve) => {
        pendingConfirm.value = {...options, resolve};
    });
}

export function settleConfirm(ok: boolean) {
    const pending = pendingConfirm.value;
    pendingConfirm.value = null;
    pending?.resolve(ok);
}
