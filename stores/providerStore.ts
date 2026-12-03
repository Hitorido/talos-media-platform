import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import {
    getDefaultProviderEnabledMap,
    initializeProviders,
    providerRegistry,
    RESTORED_SOURCE_IDS,
} from '@/providers';
import { appPersistStorage } from '@/stores/persistStorage';
import type { ProviderStatus } from '@/types/provider';

type ProviderPreferences = {
  enabled: Record<string, boolean>;
  preferredByMediaType: Partial<Record<string, string>>;
  statusOverrides: Record<string, ProviderStatus>;
  // Kotatsu-specific: selected individual source ID (e.g., "MANGADEX")
  selectedKotatsuSource: string | null;
};

type ProviderStoreState = ProviderPreferences & {
  isProviderEnabled: (providerId: string) => boolean;
  setProviderEnabled: (providerId: string, enabled: boolean) => void;
  setPreferredProvider: (mediaType: string, providerId: string) => void;
  getPreferredProvider: (mediaType: string) => string | undefined;
  setProviderStatus: (providerId: string, status: ProviderStatus) => void;
  getProviderStatus: (providerId: string) => ProviderStatus;
  setSelectedKotatsuSource: (sourceId: string | null) => void;
  getSelectedKotatsuSource: () => string | null;
};

/**
 * Bumped whenever provider registration or defaults change so one-time
 * migrations run exactly once. After migrating, persisted user enable/disable
 * choices are preserved on every later launch.
 */
const PROVIDER_STATE_VERSION = 2;

/** Consumet is excluded from active providers and must not appear in saved state. */
const CONSUMET_ID_PATTERN = /consumet/i;

function isConsumetId(value: string | undefined): boolean {
  return Boolean(value && CONSUMET_ID_PATTERN.test(value));
}

function getActiveProviderIds(): Set<string> {
  initializeProviders();
  return new Set(providerRegistry.list().map((provider) => provider.definition.id));
}

function mergeEnabledState(persisted?: Record<string, boolean>): Record<string, boolean> {
  initializeProviders();
  const defaults = getDefaultProviderEnabledMap();
  const validIds = getActiveProviderIds();
  const merged: Record<string, boolean> = { ...defaults };

  if (!persisted) return merged;

  for (const [providerId, enabled] of Object.entries(persisted)) {
    if (typeof enabled !== 'boolean') continue;
    if (isConsumetId(providerId) || !validIds.has(providerId)) continue;
    merged[providerId] = enabled;
  }

  return merged;
}

export const useProviderStore = create<ProviderStoreState>()(
  persist(
    (set, get) => ({
      enabled: getDefaultProviderEnabledMap(),
      preferredByMediaType: {
        manga: 'mangadex',
        manhwa: 'mangadex',
        manhua: 'mangadex',
        anime: 'kitsu-anime',
        novel: 'novelcodex',
      },
      statusOverrides: {},
      selectedKotatsuSource: null,

      isProviderEnabled: (providerId) => get().enabled[providerId] === true,

      setProviderEnabled: (providerId, enabled) => {
        set((state) => {
          const preferredByMediaType = { ...state.preferredByMediaType };
          if (!enabled) {
            for (const [mediaType, preferredId] of Object.entries(preferredByMediaType)) {
              if (preferredId === providerId) delete preferredByMediaType[mediaType];
            }
          }
          return {
            enabled: { ...state.enabled, [providerId]: enabled },
            preferredByMediaType,
          };
        });
      },

      setPreferredProvider: (mediaType, providerId) => {
        set((state) => ({
          preferredByMediaType: {
            ...state.preferredByMediaType,
            [mediaType]: providerId,
          },
        }));
      },

      getPreferredProvider: (mediaType) => get().preferredByMediaType[mediaType],

      setProviderStatus: (providerId, status) => {
        set((state) => ({
          statusOverrides: {
            ...state.statusOverrides,
            [providerId]: status,
          },
        }));
      },

      getProviderStatus: (providerId) => {
        const override = get().statusOverrides[providerId];
        if (override) return override;
        initializeProviders();
        return providerRegistry.get(providerId)?.definition.status ?? 'unavailable';
      },

      setSelectedKotatsuSource: (sourceId) => {
        set({ selectedKotatsuSource: sourceId });
      },

      getSelectedKotatsuSource: () => get().selectedKotatsuSource,
    }),
    {
      name: 'providers',
      version: PROVIDER_STATE_VERSION,
      storage: createJSONStorage(() => appPersistStorage),
      partialize: (state) => ({
        enabled: state.enabled,
        preferredByMediaType: state.preferredByMediaType,
        statusOverrides: state.statusOverrides,
        selectedKotatsuSource: state.selectedKotatsuSource,
      }),
      migrate: (persisted, version) => {
        const saved = persisted as Partial<ProviderPreferences> | undefined;
        const enabled: Record<string, boolean> = { ...saved?.enabled };
        const preferredByMediaType = { ...saved?.preferredByMediaType };
        const statusOverrides: Record<string, ProviderStatus> = { ...saved?.statusOverrides };
        const selectedKotatsuSource = saved?.selectedKotatsuSource ?? null;
        const activeIds = getActiveProviderIds();

        // Drop stale/removed Consumet entries so they never reappear in Sources.
        for (const id of Object.keys(enabled)) {
          if (isConsumetId(id) || !activeIds.has(id)) delete enabled[id];
        }
        for (const id of Object.keys(statusOverrides))
          if (isConsumetId(id) || !activeIds.has(id)) delete statusOverrides[id];
        for (const [mediaType, providerId] of Object.entries(preferredByMediaType)) {
          if (isConsumetId(providerId) || !activeIds.has(providerId ?? ''))
            delete preferredByMediaType[mediaType];
        }

        // One-time restoration only: an earlier build disabled backend-backed sources
        // while the Render gateway was temporarily unreachable. Re-enable them once,
        // and clear stale failure overrides so they show as usable again.
        if (version < PROVIDER_STATE_VERSION) {
          for (const providerId of RESTORED_SOURCE_IDS) {
            enabled[providerId] = true;
            delete statusOverrides[providerId];
          }
          if (!preferredByMediaType.novel || preferredByMediaType.novel === 'builtin-mock') {
            preferredByMediaType.novel = 'novelcodex';
          }
        }

        return { ...saved, enabled, preferredByMediaType, statusOverrides, selectedKotatsuSource };
      },
      merge: (persisted, current) => {
        const saved = persisted as Partial<ProviderPreferences> | undefined;
        const activeProviderIds = getActiveProviderIds();
        const sanitizedEnabled = Object.fromEntries(
          Object.entries({ ...current.enabled, ...saved?.enabled }).filter(
            ([providerId, enabled]) =>
              typeof enabled === 'boolean' &&
              !isConsumetId(providerId) &&
              activeProviderIds.has(providerId),
          ),
        );
        const sanitizedPreferredByMediaType = Object.fromEntries(
          Object.entries({ ...current.preferredByMediaType, ...saved?.preferredByMediaType }).filter(
            ([mediaType, providerId]) => {
              const value = providerId ?? '';
              return (
                typeof mediaType === 'string' &&
                typeof value === 'string' &&
                !isConsumetId(value) &&
                activeProviderIds.has(value)
              );
            },
          ),
        );
        const sanitizedStatusOverrides = Object.fromEntries(
          Object.entries({ ...current.statusOverrides, ...saved?.statusOverrides }).filter(
            ([providerId, status]) =>
              typeof status === 'string' &&
              !isConsumetId(providerId) &&
              activeProviderIds.has(providerId),
          ),
        );

        return {
          ...current,
          ...saved,
          enabled: mergeEnabledState(sanitizedEnabled),
          preferredByMediaType: sanitizedPreferredByMediaType,
          statusOverrides: sanitizedStatusOverrides,
          selectedKotatsuSource: saved?.selectedKotatsuSource ?? current.selectedKotatsuSource,
        };
      },
    },
  ),
);
