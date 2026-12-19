import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { engine, eventPayload } from './services/engine';

/** Only the id matters: the engine fetches audio by video id. */
export type Downloadable = { videoId: string };

/**
 * What is on this device, and what is on its way.
 *
 * The engine owns the files; this keeps the list the screens render. A batch
 * is keyed by whatever asked for it — a playlist id, for instance — so one
 * row's count never borrows another's progress.
 */
export interface Batch {
  done: number;
  total: number;
  failed: number;
}

interface DownloadsValue {
  ready: boolean;
  /** Ids with playable audio already on disk. */
  cached: Set<string>;
  batches: Record<string, Batch>;
  start: (key: string, tracks: Downloadable[]) => void;
  remove: (tracks: Downloadable[]) => Promise<number>;
  refresh: () => Promise<void>;
}

const DownloadsContext = createContext<DownloadsValue>({
  ready: false,
  cached: new Set(),
  batches: {},
  start: () => undefined,
  remove: async () => 0,
  refresh: async () => undefined,
});

export function useDownloads(): DownloadsValue {
  return useContext(DownloadsContext);
}

function batchFrom(payload: Record<string, unknown>): { key: string; batch: Batch } | null {
  const key = typeof payload.key === 'string' ? payload.key : '';
  if (!key) return null;
  return {
    key,
    batch: {
      done: Number(payload.done ?? 0),
      total: Number(payload.total ?? 0),
      failed: Number(payload.failed ?? 0),
    },
  };
}

export function DownloadsProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [cached, setCached] = useState<Set<string>>(new Set());
  const [batches, setBatches] = useState<Record<string, Batch>>({});
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    const ids = await engine.downloadedIds().catch(() => [] as string[]);
    setCached(new Set(ids));
  }, []);

  useEffect(() => {
    let alive = true;
    void refresh().finally(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [refresh]);

  useEffect(() => {
    return engine.subscribe(event => {
      if (event.name !== 'download:progress' && event.name !== 'download:done') return;
      const parsed = batchFrom(eventPayload(event));
      if (!parsed) return;
      const finished = event.name === 'download:done';
      setBatches(current => {
        const next = { ...current };
        if (finished) delete next[parsed.key];
        else next[parsed.key] = parsed.batch;
        return next;
      });
      // The file list is the truth; a finished batch has to re-read it.
      if (finished) void refresh();
    });
  }, [refresh]);

  const start = useCallback(
    (key: string, tracks: Downloadable[]) => {
      const targets = tracks.filter(track => track.videoId);
      if (targets.length === 0) return;
      setBatches(current => ({ ...current, [key]: { done: 0, total: targets.length, failed: 0 } }));
      void engine.download(targets, key);
    },
    [],
  );

  const remove = useCallback(
    async (tracks: Downloadable[]) => {
      const ids = tracks.map(track => track.videoId).filter(Boolean);
      if (ids.length === 0) return 0;
      const removed = await engine.removeDownloads(ids).catch(() => 0);
      await refresh();
      return removed;
    },
    [refresh],
  );

  const value = useMemo(
    () => ({ ready, cached, batches, start, remove, refresh }),
    [batches, cached, ready, refresh, remove, start],
  );

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
}
