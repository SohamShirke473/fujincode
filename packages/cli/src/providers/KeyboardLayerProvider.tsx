import { useKeyboard, useRenderer } from "@opentui/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

export type KeyboardResponder = () => boolean;

export interface KeyboardLayerContextValue {
  push: (id: string, responder?: KeyboardResponder) => void;
  pop: (id: string) => void;
  isTopLayer: (id: string) => boolean;
  setResponder: (id: string, responder: KeyboardResponder | null) => void;
}

const BASE_LAYER_ID = "base";

const KeyboardLayerContext = createContext<KeyboardLayerContextValue | null>(
  null,
);

export function useKeyboardLayer(): KeyboardLayerContextValue {
  const context = useContext(KeyboardLayerContext);
  if (!context) {
    throw new Error(
      "useKeyboardLayer must be used within a KeyboardLayerProvider",
    );
  }
  return context;
}

export interface KeyboardLayerProviderProps {
  children: ReactNode;
}

export function KeyboardLayerProvider({
  children,
}: KeyboardLayerProviderProps) {
  const [stack, setStack] = useState<string[]>([BASE_LAYER_ID]);
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const respondersRef = useRef<Map<string, KeyboardResponder>>(new Map());
  const renderer = useRenderer();

  const push = useCallback((id: string, responder?: KeyboardResponder) => {
    if (responder) {
      respondersRef.current.set(id, responder);
    }

    const prev = stackRef.current;
    if (prev[prev.length - 1] === id) {
      return;
    }

    const next = [...prev.filter((layer) => layer !== id), id];
    stackRef.current = next;
    setStack(next);
  }, []);

  const pop = useCallback((id: string) => {
    respondersRef.current.delete(id);
    const prev = stackRef.current;
    if (!prev.includes(id)) {
      return;
    }

    const next = prev.filter((layer) => layer !== id);
    stackRef.current = next;
    setStack(next);
  }, []);

  const isTopLayer = useCallback(
    (id: string) => {
      void stack;
      const current = stackRef.current;
      return current.length > 0 && current[current.length - 1] === id;
    },
    [stack],
  );

  const setResponder = useCallback(
    (id: string, responder: KeyboardResponder | null) => {
      if (responder) {
        respondersRef.current.set(id, responder);
      } else {
        respondersRef.current.delete(id);
      }
    },
    [],
  );

  useKeyboard((key) => {
    if (!key.ctrl || key.name !== "c") return;

    const currentStack = stackRef.current;
    for (let i = currentStack.length - 1; i >= 0; i--) {
      const layerId = currentStack[i];
      if (!layerId) continue;
      const responder = respondersRef.current.get(layerId);
      if (responder?.()) {
        key.preventDefault();
        return;
      }
    }

    renderer.destroy();
  });

  const value = useMemo<KeyboardLayerContextValue>(
    () => ({ push, pop, isTopLayer, setResponder }),
    [push, pop, isTopLayer, setResponder],
  );

  return (
    <KeyboardLayerContext.Provider value={value}>
      {children}
    </KeyboardLayerContext.Provider>
  );
}
