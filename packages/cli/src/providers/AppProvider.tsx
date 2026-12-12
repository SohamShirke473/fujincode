import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_PROVIDERS_CONFIG,
  EMPTY_MODELS_CACHE,
  listProviders,
  loadModelsCache,
  loadProvidersConfig,
  type ModelsCache,
  type ProviderStatus,
  refreshModelsCache,
  removeCustomProvider,
  removeProviderApiKey,
  resolveDefaultSelection,
  setDefaultModelSelection,
  setProviderApiKey,
  upsertCustomProvider,
} from "@fujincode/core";
import { type AppDatabase, createDb } from "@fujincode/db";
import {
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  type OpenAICompatibleProviderConfig,
  type ProvidersConfig,
  resolveWorkspaceRoot,
} from "@fujincode/shared";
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

const MODELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface AppContextValue {
  readonly db: AppDatabase;
  readonly workspaceRoot: string;
  readonly env: Record<string, string | undefined>;
  readonly providersConfig: ProvidersConfig;
  readonly providers: ProviderStatus[];
  readonly providerId: string;
  readonly modelId: string;
  readonly isRefreshingModels: boolean;
  selectModel: (providerId: string, modelId: string) => Promise<void>;
  saveApiKey: (providerId: string, apiKey: string) => Promise<void>;
  deleteApiKey: (providerId: string) => Promise<void>;
  saveCustomProvider: (
    provider: Omit<OpenAICompatibleProviderConfig, "type"> & {
      type?: "openai-compatible";
    },
  ) => Promise<void>;
  deleteCustomProvider: (providerId: string) => Promise<void>;
  refreshProviders: () => Promise<void>;
  refreshModels: (
    providerIds?: readonly string[],
  ) => Promise<{ errors: Record<string, string> }>;
}

export interface AppProviderProps {
  children: ReactNode;
  db?: AppDatabase;
  dbPath?: string;
  workspaceRoot?: string;
  initialProviderId?: string;
  initialModelId?: string;
  providersConfigPath?: string;
  modelsCachePath?: string;
  env?: Record<string, string | undefined>;
}

const AppContext = createContext<AppContextValue | null>(null);

function pickInitialSelection(
  config: ProvidersConfig,
  env: Record<string, string | undefined>,
  modelsCache?: ModelsCache,
) {
  const detected = resolveDefaultSelection(config, env, modelsCache);
  return {
    providerId: detected?.providerId ?? DEFAULT_PROVIDER,
    modelId: detected?.modelId ?? DEFAULT_MODEL,
  };
}

function resolveWorkspaceRootSync(cwd: string): string {
  try {
    return realpathSync(resolve(cwd));
  } catch {
    return cwd;
  }
}

export function AppProvider({
  children,
  db: externalDb,
  dbPath,
  workspaceRoot: initialWorkspace,
  initialProviderId,
  initialModelId,
  providersConfigPath,
  modelsCachePath,
  env = process.env,
}: AppProviderProps) {
  const [ownedDb, setOwnedDb] = useState<ReturnType<typeof createDb> | null>(
    () => (externalDb ? null : createDb(dbPath)),
  );
  const ownedDbRef = useRef(ownedDb);
  ownedDbRef.current = ownedDb;
  const db = externalDb ?? (ownedDb as ReturnType<typeof createDb>).db;

  useEffect(() => {
    if (!externalDb && !ownedDbRef.current) {
      const reopened = createDb(dbPath);
      ownedDbRef.current = reopened;
      setOwnedDb(reopened);
    }
    return () => {
      ownedDbRef.current?.sqlite.close();
      ownedDbRef.current = null;
    };
  }, [dbPath, externalDb]);

  const [workspaceRoot, setWorkspaceRoot] = useState(() =>
    resolveWorkspaceRootSync(initialWorkspace ?? process.cwd()),
  );

  useEffect(() => {
    let active = true;
    void resolveWorkspaceRoot(initialWorkspace ?? process.cwd())
      .then((canonical) => {
        if (active) setWorkspaceRoot(canonical);
      })
      .catch(() => {
        // Keep raw cwd if canonical resolution fails
      });
    return () => {
      active = false;
    };
  }, [initialWorkspace]);

  const initialSelection = useMemo(
    () => pickInitialSelection(DEFAULT_PROVIDERS_CONFIG, env),
    [env],
  );

  const [providersConfig, setProvidersConfig] = useState<ProvidersConfig>(
    DEFAULT_PROVIDERS_CONFIG,
  );
  const [modelsCache, setModelsCache] =
    useState<ModelsCache>(EMPTY_MODELS_CACHE);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const hasExplicitModel = Boolean(initialProviderId && initialModelId);
  const [providerId, setProviderId] = useState<string>(
    initialProviderId ?? initialSelection.providerId,
  );
  const [modelId, setModelId] = useState<string>(
    initialModelId ?? initialSelection.modelId,
  );
  const providerIdRef = useRef(providerId);
  providerIdRef.current = providerId;
  const modelIdRef = useRef(modelId);
  modelIdRef.current = modelId;
  const userSelectedRef = useRef(hasExplicitModel);
  const configRef = useRef<ProvidersConfig>(DEFAULT_PROVIDERS_CONFIG);
  const cacheRef = useRef<ModelsCache>(EMPTY_MODELS_CACHE);
  const configVersionRef = useRef(0);
  const activeRefreshCountRef = useRef(0);
  const latestRefreshIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncSelection = useCallback(
    (
      config: ProvidersConfig,
      cache: ModelsCache,
      forceSyncSelection = false,
    ) => {
      if (forceSyncSelection || !userSelectedRef.current) {
        const next = pickInitialSelection(config, env, cache);
        providerIdRef.current = next.providerId;
        modelIdRef.current = next.modelId;
        setProviderId(next.providerId);
        setModelId(next.modelId);
      }
    },
    [env],
  );

  const applyLoadedConfig = useCallback(
    (
      loaded: ProvidersConfig,
      cache: ModelsCache = cacheRef.current,
      forceSyncSelection = false,
      selectionConfig: ProvidersConfig = loaded,
    ) => {
      configRef.current = loaded;
      setProvidersConfig(loaded);
      syncSelection(selectionConfig, cache, forceSyncSelection);
    },
    [syncSelection],
  );

  const refreshModels = useCallback(
    async (
      providerIds?: readonly string[],
      configOverride?: ProvidersConfig,
    ): Promise<{ errors: Record<string, string> }> => {
      const targetConfig = configOverride ?? configRef.current;
      const configuredIds =
        providerIds ??
        listProviders(targetConfig, env, cacheRef.current)
          .filter((p) => p.configured)
          .map((p) => p.id);

      if (configuredIds.length === 0) {
        return { errors: {} };
      }

      const refreshId = ++latestRefreshIdRef.current;
      activeRefreshCountRef.current += 1;
      if (mountedRef.current) setIsRefreshingModels(true);
      try {
        const { cache, errors } = await refreshModelsCache({
          config: targetConfig,
          env,
          providerIds: configuredIds,
          cachePath: modelsCachePath,
        });
        if (mountedRef.current && refreshId === latestRefreshIdRef.current) {
          cacheRef.current = cache;
          setModelsCache(cache);
          syncSelection(configRef.current, cache);
        }
        return { errors };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return { errors: { _: reason } };
      } finally {
        activeRefreshCountRef.current = Math.max(
          0,
          activeRefreshCountRef.current - 1,
        );
        if (mountedRef.current && activeRefreshCountRef.current === 0) {
          setIsRefreshingModels(false);
        }
      }
    },
    [env, modelsCachePath, syncSelection],
  );

  const refreshProviders = useCallback(async () => {
    const loadVersion = configVersionRef.current;
    try {
      const [loaded, cached] = await Promise.all([
        loadProvidersConfig(providersConfigPath),
        loadModelsCache(modelsCachePath),
      ]);
      if (!mountedRef.current || configVersionRef.current !== loadVersion) {
        return;
      }
      cacheRef.current = cached;
      setModelsCache(cached);
      applyLoadedConfig(loaded, cached);
    } catch {
      // Keep current config state if config file is temporarily unreadable
    }
  }, [applyLoadedConfig, modelsCachePath, providersConfigPath]);

  useEffect(() => {
    let active = true;
    const loadVersion = configVersionRef.current;
    void Promise.all([
      loadProvidersConfig(providersConfigPath).catch(
        () => DEFAULT_PROVIDERS_CONFIG,
      ),
      loadModelsCache(modelsCachePath).catch(() => EMPTY_MODELS_CACHE),
    ]).then(([loaded, cached]) => {
      if (!active || configVersionRef.current !== loadVersion) return;
      cacheRef.current = cached;
      setModelsCache(cached);
      applyLoadedConfig(loaded, cached);

      const now = Date.now();
      const staleIds = listProviders(loaded, env, cached)
        .filter((p) => {
          if (!p.configured) return false;
          const entry = cached.providers[p.id];
          if (!entry || entry.models.length === 0) return true;
          return now - entry.fetchedAt > MODELS_CACHE_TTL_MS;
        })
        .map((p) => p.id);

      if (staleIds.length > 0) {
        void refreshModels(staleIds, loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [
    applyLoadedConfig,
    env,
    modelsCachePath,
    providersConfigPath,
    refreshModels,
  ]);

  const selectModel = useCallback(
    async (nextProviderId: string, nextModelId: string) => {
      const prevUserSelected = userSelectedRef.current;
      const prevProviderId = providerIdRef.current;
      const prevModelId = modelIdRef.current;

      configVersionRef.current += 1;
      userSelectedRef.current = true;
      providerIdRef.current = nextProviderId;
      modelIdRef.current = nextModelId;
      setProviderId(nextProviderId);
      setModelId(nextModelId);

      try {
        const updated = await setDefaultModelSelection(
          { providerId: nextProviderId, modelId: nextModelId },
          providersConfigPath,
        );
        if (!mountedRef.current) return;
        configRef.current = updated;
        setProvidersConfig(updated);
      } catch (error) {
        if (mountedRef.current) {
          userSelectedRef.current = prevUserSelected;
          providerIdRef.current = prevProviderId;
          modelIdRef.current = prevModelId;
          setProviderId(prevProviderId);
          setModelId(prevModelId);
        }
        throw error;
      }
    },
    [providersConfigPath],
  );

  const saveApiKey = useCallback(
    async (targetProviderId: string, apiKey: string) => {
      configVersionRef.current += 1;
      const updated = await setProviderApiKey(
        targetProviderId,
        apiKey,
        providersConfigPath,
      );
      if (!mountedRef.current) return;
      applyLoadedConfig(updated);
      void refreshModels([targetProviderId], updated);
    },
    [applyLoadedConfig, providersConfigPath, refreshModels],
  );

  const deleteApiKey = useCallback(
    async (targetProviderId: string) => {
      configVersionRef.current += 1;
      const updated = await removeProviderApiKey(
        targetProviderId,
        providersConfigPath,
      );
      if (!mountedRef.current) return;
      const clearingActive = providerIdRef.current === targetProviderId;
      const selectionConfig =
        clearingActive && updated.defaultProvider === targetProviderId
          ? { ...updated, defaultProvider: undefined, defaultModel: undefined }
          : updated;
      applyLoadedConfig(
        updated,
        cacheRef.current,
        clearingActive,
        selectionConfig,
      );
    },
    [applyLoadedConfig, providersConfigPath],
  );

  const saveCustomProvider = useCallback(
    async (
      provider: Omit<OpenAICompatibleProviderConfig, "type"> & {
        type?: "openai-compatible";
      },
    ) => {
      configVersionRef.current += 1;
      const updated = await upsertCustomProvider(provider, providersConfigPath);
      if (!mountedRef.current) return;
      applyLoadedConfig(updated);
      void refreshModels([provider.id], updated);
    },
    [applyLoadedConfig, providersConfigPath, refreshModels],
  );

  const deleteCustomProvider = useCallback(
    async (targetProviderId: string) => {
      configVersionRef.current += 1;
      const updated = await removeCustomProvider(
        targetProviderId,
        providersConfigPath,
      );
      if (!mountedRef.current) return;
      applyLoadedConfig(
        updated,
        cacheRef.current,
        providerIdRef.current === targetProviderId,
      );
    },
    [applyLoadedConfig, providersConfigPath],
  );

  const providers = useMemo(
    () => listProviders(providersConfig, env, modelsCache),
    [providersConfig, env, modelsCache],
  );

  const publicRefreshModels = useCallback(
    (ids?: readonly string[]) => refreshModels(ids),
    [refreshModels],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      db,
      workspaceRoot,
      env,
      providersConfig,
      providers,
      providerId,
      modelId,
      isRefreshingModels,
      selectModel,
      saveApiKey,
      deleteApiKey,
      saveCustomProvider,
      deleteCustomProvider,
      refreshProviders,
      refreshModels: publicRefreshModels,
    }),
    [
      db,
      workspaceRoot,
      env,
      providersConfig,
      providers,
      providerId,
      modelId,
      isRefreshingModels,
      selectModel,
      saveApiKey,
      deleteApiKey,
      saveCustomProvider,
      deleteCustomProvider,
      refreshProviders,
      publicRefreshModels,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used within AppProvider");
  }
  return ctx;
}
