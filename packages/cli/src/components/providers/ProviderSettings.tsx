import type { ProviderStatus } from "@fujincode/core";
import {
  BUILTIN_PROVIDER_IDS,
  CustomProviderIdSchema,
} from "@fujincode/shared";
import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import {
  useApp,
  useDialog,
  useKeyboardLayer,
  useTheme,
  useToast,
} from "../../providers/index.ts";
import { DIALOG_LAYER_ID } from "../dialog/index.ts";

const MAX_VISIBLE_ROWS = 10;
const DEFAULT_DIALOG_WIDTH = 68;
const DIALOG_HORIZONTAL_MARGIN = 4;
const ROW_HORIZONTAL_CHROME = 8;
const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_PROVIDER_IDS);

function truncateLabel(value: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (value.length <= maxWidth) return value;
  if (maxWidth === 1) return "…";
  return `${value.slice(0, maxWidth - 1)}…`;
}

type CustomStep = "id" | "baseURL" | "defaultModel" | "apiKey";

interface CustomDraft {
  id: string;
  baseURL: string;
  defaultModel: string;
}

type SettingsMode =
  | { kind: "list" }
  | { kind: "api-key"; providerId: string }
  | { kind: "add-custom"; step: CustomStep; draft: CustomDraft };

const STEP_META: Record<
  CustomStep,
  { number: number; label: string; placeholder: string }
> = {
  id: {
    number: 1,
    label: "Provider ID slug",
    placeholder: "e.g. ollama, groq, my-vllm",
  },
  baseURL: {
    number: 2,
    label: "Base URL",
    placeholder: "e.g. http://localhost:11434/v1",
  },
  defaultModel: {
    number: 3,
    label: "Default model ID",
    placeholder: "e.g. qwen2.5-coder",
  },
  apiKey: {
    number: 4,
    label: "API Key (optional)",
    placeholder: "Press Enter to skip for keyless servers",
  },
};

const PREVIOUS_STEP: Record<CustomStep, CustomStep | null> = {
  id: null,
  baseURL: "id",
  defaultModel: "baseURL",
  apiKey: "defaultModel",
};

function getProviderBadge(provider: ProviderStatus): {
  label: "saved" | "env" | "keyless" | "not set";
  tone: "success" | "info" | "muted";
} {
  if (provider.apiKeySource === "config") {
    return { label: "saved", tone: "success" };
  }
  if (provider.apiKeySource === "env") {
    return { label: "env", tone: "info" };
  }
  if (!provider.requiresApiKey) {
    return { label: "keyless", tone: "info" };
  }
  return { label: "not set", tone: "muted" };
}

function isValidUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function ProviderSettings() {
  const {
    providers,
    saveApiKey,
    deleteApiKey,
    saveCustomProvider,
    deleteCustomProvider,
  } = useApp();
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const dialog = useDialog();
  const toast = useToast();
  const dimensions = useTerminalDimensions();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [mode, setMode] = useState<SettingsMode>({ kind: "list" });
  const [selectedIndex, setSelectedIndex] = useState(0);

  const totalRows = providers.length + 1;
  const activeProvider =
    mode.kind === "api-key"
      ? providers.find((provider) => provider.id === mode.providerId)
      : undefined;

  useEffect(() => {
    setSelectedIndex((prev) => Math.min(prev, providers.length));
  }, [providers.length]);

  useEffect(() => {
    if (mode.kind === "api-key" && !activeProvider) {
      setMode({ kind: "list" });
    }
  }, [mode.kind, activeProvider]);

  useEffect(() => {
    if (mode.kind !== "list") return;
    const scrollbox = scrollboxRef.current;
    if (!scrollbox) return;

    const viewportTop = scrollbox.scrollTop;
    const viewportBottom = viewportTop + MAX_VISIBLE_ROWS - 1;

    if (selectedIndex < viewportTop) {
      scrollbox.scrollTo({ x: 0, y: selectedIndex });
    } else if (selectedIndex > viewportBottom) {
      scrollbox.scrollTo({
        x: 0,
        y: selectedIndex - MAX_VISIBLE_ROWS + 1,
      });
    }
  }, [mode.kind, selectedIndex]);

  useKeyboard((key) => {
    if (!isTopLayer(DIALOG_LAYER_ID)) return;

    if (mode.kind !== "list") {
      if (key.name === "tab") {
        key.preventDefault();
        if (busyRef.current) return;
        if (mode.kind === "api-key") {
          setMode({ kind: "list" });
          return;
        }
        const prevStep = PREVIOUS_STEP[mode.step];
        if (!prevStep) {
          setMode({ kind: "list" });
        } else {
          setMode({ kind: "add-custom", step: prevStep, draft: mode.draft });
        }
      }
      return;
    }

    if (key.name === "up") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev <= 0 ? totalRows - 1 : prev - 1));
      return;
    }

    if (key.name === "down") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev >= totalRows - 1 ? 0 : prev + 1));
      return;
    }

    if (key.name === "return") {
      key.preventDefault();
      if (busyRef.current) return;
      if (selectedIndex === providers.length) {
        setMode({
          kind: "add-custom",
          step: "id",
          draft: { id: "", baseURL: "", defaultModel: "" },
        });
        return;
      }
      const target = providers[selectedIndex];
      if (target) {
        setMode({ kind: "api-key", providerId: target.id });
      }
      return;
    }

    if (key.name === "x" && !key.ctrl && !key.meta) {
      const target = providers[selectedIndex];
      if (target?.apiKeySource !== "config") return;
      key.preventDefault();
      if (busyRef.current) return;

      busyRef.current = true;
      void (async () => {
        try {
          await deleteApiKey(target.id);
          toast.show({
            message: `Removed saved API key for ${target.name}`,
            variant: "info",
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          toast.show({
            message: `Failed to clear API key: ${reason}`,
            variant: "error",
          });
        } finally {
          busyRef.current = false;
        }
      })();
      return;
    }

    if (key.name === "d" && !key.ctrl && !key.meta) {
      const target = providers[selectedIndex];
      if (!target?.isCustom) return;
      key.preventDefault();
      if (busyRef.current) return;

      busyRef.current = true;
      void (async () => {
        try {
          await deleteCustomProvider(target.id);
          toast.show({
            message: `Deleted custom provider ${target.name}`,
            variant: "info",
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          toast.show({
            message: `Failed to delete provider: ${reason}`,
            variant: "error",
          });
        } finally {
          busyRef.current = false;
        }
      })();
    }
  });

  const handleApiKeySubmit = (rawValue: string) => {
    if (mode.kind !== "api-key" || !activeProvider || busyRef.current) return;

    const trimmed = rawValue.trim();
    if (!trimmed) {
      toast.show({
        message: "API key cannot be empty",
        variant: "error",
      });
      return;
    }

    busyRef.current = true;
    void (async () => {
      try {
        await saveApiKey(activeProvider.id, trimmed);
        if (!mountedRef.current) return;
        toast.show({
          message: `Saved API key for ${activeProvider.name}`,
          variant: "success",
        });
        setMode({ kind: "list" });
      } catch (error) {
        if (!mountedRef.current) return;
        const reason = error instanceof Error ? error.message : String(error);
        toast.show({
          message: `Failed to save API key: ${reason}`,
          variant: "error",
        });
      } finally {
        busyRef.current = false;
      }
    })();
  };

  const handleCustomStepSubmit = (rawValue: string) => {
    if (mode.kind !== "add-custom" || busyRef.current) return;

    const trimmed = rawValue.trim();

    if (mode.step === "id") {
      const normalized = trimmed.toLowerCase();
      const parsed = CustomProviderIdSchema.safeParse(normalized);
      if (!parsed.success) {
        toast.show({
          message:
            parsed.error.issues[0]?.message ??
            "Provider ID must be lowercase alphanumeric with '-' or '_'",
          variant: "error",
        });
        return;
      }
      if (BUILTIN_IDS.has(normalized)) {
        toast.show({
          message: `"${normalized}" is reserved for a built-in provider`,
          variant: "error",
        });
        return;
      }
      setMode({
        kind: "add-custom",
        step: "baseURL",
        draft: { ...mode.draft, id: normalized },
      });
      return;
    }

    if (mode.step === "baseURL") {
      if (!isValidUrl(trimmed)) {
        toast.show({
          message: "Enter a valid http:// or https:// base URL",
          variant: "error",
        });
        return;
      }
      setMode({
        kind: "add-custom",
        step: "defaultModel",
        draft: { ...mode.draft, baseURL: trimmed },
      });
      return;
    }

    if (mode.step === "defaultModel") {
      if (!trimmed) {
        toast.show({
          message: "Default model ID cannot be empty",
          variant: "error",
        });
        return;
      }
      setMode({
        kind: "add-custom",
        step: "apiKey",
        draft: { ...mode.draft, defaultModel: trimmed },
      });
      return;
    }

    busyRef.current = true;
    const { id, baseURL, defaultModel } = mode.draft;
    void (async () => {
      try {
        await saveCustomProvider({
          id,
          name: id,
          baseURL,
          defaultModel,
          ...(trimmed ? { apiKey: trimmed } : {}),
        });
        if (!mountedRef.current) return;
        toast.show({
          message: `Added custom provider ${id}`,
          variant: "success",
        });
        setMode({ kind: "list" });
      } catch (error) {
        if (!mountedRef.current) return;
        const reason = error instanceof Error ? error.message : String(error);
        toast.show({
          message: `Failed to save provider: ${reason}`,
          variant: "error",
        });
      } finally {
        busyRef.current = false;
      }
    })();
  };

  if (mode.kind === "api-key" && activeProvider) {
    const envHint =
      activeProvider.envVars.length > 0
        ? `Env: ${activeProvider.envVars.join(" / ")}`
        : activeProvider.baseURL
          ? `Base URL: ${activeProvider.baseURL}`
          : "Stored in ~/.fujincode/providers.json";

    return (
      <box flexDirection="column" gap={1}>
        <box flexDirection="column">
          <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
            {`${activeProvider.name} API Key`}
          </text>
          <text fg={colors.textMuted}>{envHint}</text>
        </box>
        <box
          width="100%"
          border
          borderStyle="single"
          borderColor={colors.accent}
          paddingX={1}
        >
          <input
            key={`api-key-${activeProvider.id}`}
            width="100%"
            focused={dialog.isOpen && isTopLayer(DIALOG_LAYER_ID)}
            placeholder="Paste API key and press Enter..."
            placeholderColor={colors.textMuted}
            textColor={colors.textBright}
            cursorColor={colors.accent}
            backgroundColor={colors.surface}
            focusedBackgroundColor={colors.surface}
            onSubmit={handleApiKeySubmit}
          />
        </box>
        <text attributes={TextAttributes.DIM}>
          {"Enter save  •  Tab back  •  Esc cancel"}
        </text>
      </box>
    );
  }

  if (mode.kind === "add-custom") {
    const meta = STEP_META[mode.step];
    const initialValue =
      mode.step === "id"
        ? mode.draft.id
        : mode.step === "baseURL"
          ? mode.draft.baseURL
          : mode.step === "defaultModel"
            ? mode.draft.defaultModel
            : "";

    return (
      <box flexDirection="column" gap={1}>
        <box flexDirection="column">
          <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
            {`Add Custom Provider (${meta.number}/4): ${meta.label}`}
          </text>
          {mode.draft.id && mode.step !== "id" ? (
            <text fg={colors.textMuted}>{`ID: ${mode.draft.id}`}</text>
          ) : null}
          {mode.draft.baseURL &&
          (mode.step === "defaultModel" || mode.step === "apiKey") ? (
            <text fg={colors.textMuted}>{`URL: ${mode.draft.baseURL}`}</text>
          ) : null}
          {mode.draft.defaultModel && mode.step === "apiKey" ? (
            <text fg={colors.textMuted}>
              {`Model: ${mode.draft.defaultModel}`}
            </text>
          ) : null}
        </box>
        <box
          width="100%"
          border
          borderStyle="single"
          borderColor={colors.accent}
          paddingX={1}
        >
          <input
            key={`add-custom-${mode.step}`}
            width="100%"
            value={initialValue}
            focused={dialog.isOpen && isTopLayer(DIALOG_LAYER_ID)}
            placeholder={meta.placeholder}
            placeholderColor={colors.textMuted}
            textColor={colors.textBright}
            cursorColor={colors.accent}
            backgroundColor={colors.surface}
            focusedBackgroundColor={colors.surface}
            onSubmit={handleCustomStepSubmit}
          />
        </box>
        <text attributes={TextAttributes.DIM}>
          {mode.step === "apiKey"
            ? "Enter save  •  Tab back  •  Esc cancel"
            : "Enter next  •  Tab back  •  Esc cancel"}
        </text>
      </box>
    );
  }

  const dialogWidth = Math.max(
    20,
    Math.min(DEFAULT_DIALOG_WIDTH, dimensions.width - DIALOG_HORIZONTAL_MARGIN),
  );
  const innerRowWidth = Math.max(4, dialogWidth - ROW_HORIZONTAL_CHROME);
  const visibleRows = Math.min(MAX_VISIBLE_ROWS, totalRows);
  const selectedProvider =
    selectedIndex < providers.length ? providers[selectedIndex] : undefined;

  const listHint = selectedProvider
    ? [
        "↑/↓ select",
        "Enter key",
        ...(selectedProvider.apiKeySource === "config" ? ["x clear"] : []),
        ...(selectedProvider.isCustom ? ["d delete"] : []),
        "Esc close",
      ].join("  •  ")
    : "↑/↓ select  •  Enter add  •  Esc close";

  const detailLine = selectedProvider
    ? selectedProvider.isCustom && selectedProvider.baseURL
      ? `${selectedProvider.baseURL}${selectedProvider.defaultModel ? ` • ${selectedProvider.defaultModel}` : ""}`
      : selectedProvider.envVars.length > 0
        ? `Env: ${selectedProvider.envVars.join(" / ")}`
        : "Press Enter to configure API key"
    : "Connect Ollama, vLLM, Groq, or any OpenAI-compatible server";

  return (
    <box flexDirection="column" gap={1}>
      <scrollbox ref={scrollboxRef} width="100%" height={visibleRows} scrollY>
        {providers.map((provider, index) => {
          const isSelected = index === selectedIndex;
          const badge = getProviderBadge(provider);
          const badgeColor =
            badge.tone === "success"
              ? colors.success
              : badge.tone === "info"
                ? colors.infoAccent
                : isSelected
                  ? colors.selectionFg
                  : colors.textMuted;
          const maxLabelWidth = Math.max(
            1,
            innerRowWidth - 2 - badge.label.length - 2,
          );
          const label = truncateLabel(
            `${provider.name}${provider.isCustom ? " (custom)" : ""}`,
            maxLabelWidth,
          );

          return (
            <box
              key={provider.id}
              width="100%"
              height={1}
              flexDirection="row"
              justifyContent="space-between"
              paddingX={1}
              backgroundColor={isSelected ? colors.selectionBg : "transparent"}
            >
              <text
                wrapMode="none"
                fg={isSelected ? colors.selectionFg : colors.text}
                attributes={
                  isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                }
              >
                {`${isSelected ? "▶" : " "} ${label}`}
              </text>
              <text
                wrapMode="none"
                fg={badgeColor}
                attributes={
                  badge.tone === "muted" && isSelected
                    ? TextAttributes.DIM
                    : TextAttributes.NONE
                }
              >
                {badge.label}
              </text>
            </box>
          );
        })}
        <box
          key="__add_custom__"
          width="100%"
          height={1}
          flexDirection="row"
          justifyContent="space-between"
          paddingX={1}
          backgroundColor={
            selectedIndex === providers.length
              ? colors.selectionBg
              : "transparent"
          }
        >
          <text
            wrapMode="none"
            fg={
              selectedIndex === providers.length
                ? colors.selectionFg
                : colors.accent
            }
            attributes={
              selectedIndex === providers.length
                ? TextAttributes.BOLD
                : TextAttributes.NONE
            }
          >
            {`${selectedIndex === providers.length ? "▶" : " "} ${truncateLabel("+ Add custom OpenAI-compatible provider", Math.max(1, innerRowWidth - 2))}`}
          </text>
        </box>
      </scrollbox>
      <text fg={colors.textMuted}>{detailLine}</text>
      <text attributes={TextAttributes.DIM}>{listHint}</text>
    </box>
  );
}
