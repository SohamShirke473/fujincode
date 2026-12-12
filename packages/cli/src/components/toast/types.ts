export type ToastVariant = "success" | "error" | "info";

export interface ToastOptions {
  message: string;
  title?: string;
  variant?: ToastVariant;
  duration?: number;
}

export interface ActiveToast {
  id: number;
  message: string;
  title?: string;
  variant: ToastVariant;
  duration: number;
}

export const DEFAULT_TOAST_DURATION = 3000;
