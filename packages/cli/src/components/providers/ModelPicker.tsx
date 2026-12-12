import type { ProviderStatus } from "@fujincode/core";
import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useApp,
  useDialog,
  useKeyboardLayer,
  useTheme,
  useToast,
} from "../../providers/index.ts";
import { DIALOG_LAYER_ID } from "../dialog/index.ts";

const MAX_VISIBLE_MODELS = 10;
const DEFAULT_DIALOG_WIDTH = 64;
const DIALOG_HORIZONTAL_MARGIN = 4;
const ROW_HORIZONTAL_CHROME = 8;

function truncateLabel(value: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (value.length <= maxWidth) return value;
  if (maxWidth === 1) return "…";
  return `${value.slice(0, maxWidth - 1)}…`;
}

interface ModelOption {
  readonly key: string;
  readonly providerId: string;
  readonly providerName: string;
  readonly modelId: string;
  readonly sourceLabel: "saved" | "env" | "keyless";
}

function buildModelOptions(
  providers: readonly ProviderStatus[],
  currentProviderId: string,
  currentModelId: string,
): ModelOption[] {
  const options: ModelOption[] = [];

  for (const provider of providers) {
    if (!provider.configured) continue;

    const seen = new Set<string>();
    const modelIds: string[] = [];

    const addModel = (id: string | undefined) => {
      const trimmed = id?.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      modelIds.push(trimmed);
    };

    for (const id of provider.models) {
      addModel(id);
    }
    addModel(provider.defaultModel);
    if (provider.id === currentProviderId) {
      addModel(currentModelId);
    }

    const sourceLabel =
      provider.apiKeySource === "config"
        ? "saved"
        : provider.apiKeySource === "env"
          ? "env"
          : "keyless";

    for (const id of modelIds) {
      options.push({
        key: `${provider.id}/${id}`,
        providerId: provider.id,
        providerName: provider.name,
        modelId: id,
        sourceLabel,
      });
    }
  }

  return options;
}

export function ModelPicker() {
  const {
    providers,
    providerId,
    modelId,
    isRefreshingModels,
    selectModel,
    refreshModels,
  } = useApp();
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const dialog = useDialog();
  const toast = useToast();
  const dimensions = useTerminalDimensions();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [query, setQuery] = useState("");

  const allOptions = useMemo(
    () => buildModelOptions(providers, providerId, modelId),
    [providers, providerId, modelId],
  );

  const options = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return allOptions;
    return allOptions.filter(
      (item) =>
        item.key.toLowerCase().includes(trimmed) ||
        item.providerName.toLowerCase().includes(trimmed),
    );
  }, [allOptions, query]);

  const [selectedIndex, setSelectedIndex] = useState(() => {
    const idx = allOptions.findIndex(
      (item) => item.providerId === providerId && item.modelId === modelId,
    );
    return Math.max(0, idx);
  });

  useEffect(() => {
    if (options.length === 0) {
      setSelectedIndex(0);
      return;
    }
    setSelectedIndex((prev) => Math.min(prev, options.length - 1));
  }, [options.length]);

  useEffect(() => {
    const scrollbox = scrollboxRef.current;
    if (!scrollbox) return;
    void options.length;

    const viewportTop = scrollbox.scrollTop;
    const viewportBottom = viewportTop + MAX_VISIBLE_MODELS - 1;

    if (selectedIndex < viewportTop) {
      scrollbox.scrollTo({ x: 0, y: selectedIndex });
    } else if (selectedIndex > viewportBottom) {
      scrollbox.scrollTo({
        x: 0,
        y: selectedIndex - MAX_VISIBLE_MODELS + 1,
      });
    }
  }, [options.length, selectedIndex]);

  const handleConfirm = useCallback(() => {
    if (savingRef.current) return;
    const selected = options[selectedIndex];
    if (!selected) return;

    savingRef.current = true;
    void (async () => {
      try {
        await selectModel(selected.providerId, selected.modelId);
        dialog.close();
        toast.show({
          message: `Model set to ${selected.providerId}/${selected.modelId}`,
          variant: "success",
        });
      } catch (error) {
        savingRef.current = false;
        const reason = error instanceof Error ? error.message : String(error);
        toast.show({
          message: `Failed to set model: ${reason}`,
          variant: "error",
        });
      }
    })();
  }, [dialog, options, selectModel, selectedIndex, toast]);

  const handleRefresh = useCallback(() => {
    if (isRefreshingModels) return;
    if (!providers.some((p) => p.configured)) {
      toast.show({
        message: "No configured providers to refresh",
        variant: "info",
      });
      return;
    }

    void (async () => {
      const { errors } = await refreshModels();
      if (!mountedRef.current) return;
      const failed = Object.entries(errors);
      if (failed.length === 0) {
        toast.show({
          message: "Refreshed available models",
          variant: "success",
        });
      } else {
        const first = failed[0];
        toast.show({
          message: `Some models failed to refresh (${first?.[0]}: ${first?.[1]})`,
          variant: "error",
        });
      }
    })();
  }, [isRefreshingModels, providers, refreshModels, toast]);

  useKeyboard((key) => {
    if (!isTopLayer(DIALOG_LAYER_ID)) return;

    if (key.ctrl && key.name === "r") {
      key.preventDefault();
      handleRefresh();
      return;
    }

    if (key.name === "return" && allOptions.length === 0) {
      key.preventDefault();
      return;
    }

    if (options.length === 0) return;

    if (key.name === "up") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      return;
    }

    if (key.name === "down") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev >= options.length - 1 ? 0 : prev + 1));
    }
  });

  const dialogWidth = Math.max(
    20,
    Math.min(DEFAULT_DIALOG_WIDTH, dimensions.width - DIALOG_HORIZONTAL_MARGIN),
  );
  const innerRowWidth = Math.max(4, dialogWidth - ROW_HORIZONTAL_CHROME);
  const visibleRows = Math.min(MAX_VISIBLE_MODELS, options.length);

  return (
    <box flexDirection="column" gap={1}>
      {allOptions.length > 0 ? (
        <box
          width="100%"
          border
          borderStyle="single"
          borderColor={colors.border}
          paddingX={1}
        >
          <input
            width="100%"
            focused={dialog.isOpen && isTopLayer(DIALOG_LAYER_ID)}
            placeholder="Filter models (e.g. gemini-2.5, claude, flash)..."
            placeholderColor={colors.textMuted}
            textColor={colors.textBright}
            cursorColor={colors.accent}
            backgroundColor={colors.surface}
            focusedBackgroundColor={colors.surface}
            onInput={(value) => {
              setQuery(value);
              setSelectedIndex(0);
            }}
            onSubmit={handleConfirm}
          />
        </box>
      ) : null}

      {allOptions.length === 0 ? (
        <text fg={colors.textMuted}>
          {"No configured providers yet. Run /settings to add an API key."}
        </text>
      ) : options.length === 0 ? (
        <text fg={colors.textMuted}>
          {`No models match "${query.trim()}".`}
        </text>
      ) : (
        <scrollbox ref={scrollboxRef} width="100%" height={visibleRows} scrollY>
          {options.map((item, index) => {
            const isSelected = index === selectedIndex;
            const isCurrent =
              item.providerId === providerId && item.modelId === modelId;
            const markerWidth = isCurrent ? 2 : 0;
            const maxLabelWidth = Math.max(
              1,
              innerRowWidth - 2 - markerWidth - item.sourceLabel.length - 2,
            );
            const label = truncateLabel(
              `${item.providerId}/${item.modelId}`,
              maxLabelWidth,
            );
            return (
              <box
                key={item.key}
                width="100%"
                height={1}
                flexDirection="row"
                justifyContent="space-between"
                paddingX={1}
                backgroundColor={
                  isSelected ? colors.selectionBg : "transparent"
                }
              >
                <text
                  wrapMode="none"
                  fg={isSelected ? colors.selectionFg : colors.text}
                  attributes={
                    isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                  }
                >
                  {`${isSelected ? "▶" : " "} ${label}${isCurrent ? " *" : ""}`}
                </text>
                <text
                  wrapMode="none"
                  fg={
                    item.sourceLabel === "saved"
                      ? colors.success
                      : isSelected
                        ? colors.selectionFg
                        : colors.textMuted
                  }
                >
                  {item.sourceLabel}
                </text>
              </box>
            );
          })}
        </scrollbox>
      )}

      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text attributes={TextAttributes.DIM}>
          {"↑/↓ select  •  Enter save  •  Ctrl+R refresh  •  Esc cancel"}
        </text>
        <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
          {isRefreshingModels
            ? "refreshing…"
            : `${options.length}/${allOptions.length}`}
        </text>
      </box>
    </box>
  );
}
