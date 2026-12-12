import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DIALOG_LAYER_ID,
  Dialog,
  type DialogConfig,
  DialogConfigSchema,
} from "../components/dialog/index.ts";
import { useKeyboardLayer } from "./KeyboardLayerProvider.tsx";

export interface DialogContextValue {
  isOpen: boolean;
  open: (config: DialogConfig) => void;
  close: () => void;
}

const DialogContext = createContext<DialogContextValue | null>(null);

export function useDialog(): DialogContextValue {
  const value = useContext(DialogContext);
  if (!value) {
    throw new Error("useDialog must be used within a DialogProvider");
  }
  return value;
}

export interface DialogProviderProps {
  children: ReactNode;
}

export function DialogProvider({ children }: DialogProviderProps) {
  const [currentDialog, setCurrentDialog] = useState<DialogConfig | null>(null);
  const currentDialogRef = useRef<DialogConfig | null>(null);
  const { push, pop } = useKeyboardLayer();

  const close = useCallback(() => {
    const closing = currentDialogRef.current;
    currentDialogRef.current = null;
    setCurrentDialog(null);
    pop(DIALOG_LAYER_ID);
    closing?.onClose?.();
  }, [pop]);

  const open = useCallback(
    (config: DialogConfig) => {
      const parsed = DialogConfigSchema.parse(config);
      const previous = currentDialogRef.current;
      currentDialogRef.current = null;
      previous?.onClose?.();

      currentDialogRef.current = parsed;
      setCurrentDialog(parsed);
      push(DIALOG_LAYER_ID, () => {
        close();
        return true;
      });
    },
    [push, close],
  );

  useEffect(() => {
    return () => {
      const closing = currentDialogRef.current;
      currentDialogRef.current = null;
      pop(DIALOG_LAYER_ID);
      closing?.onClose?.();
    };
  }, [pop]);

  const value = useMemo<DialogContextValue>(
    () => ({
      isOpen: currentDialog !== null,
      open,
      close,
    }),
    [currentDialog, open, close],
  );

  return (
    <DialogContext.Provider value={value}>
      {children}
      <Dialog dialog={currentDialog} onClose={close} />
    </DialogContext.Provider>
  );
}
