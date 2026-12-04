import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { TrailEntry } from "@/lib/passport/trail";

export const MAX_ENTRIES_PER_TRAIL = 100;

export type StoredTrail = {
    agentName: string;
    agentType: string;
    entries: TrailEntry[];
};

type PassportStore = {
    trails: Record<string, StoredTrail>;
    startTrail: (did: string, agentName: string, agentType: string, genesis: TrailEntry) => void;
    addEntry: (did: string, entry: TrailEntry) => void;
    importTrail: (did: string, entries: TrailEntry[]) => void;
    removeTrail: (did: string) => void;
};

export const usePassportStore = create<PassportStore>()(
    persist(
        (set) => ({
            trails: {},
            startTrail: (did, agentName, agentType, genesis) =>
                set((s) => ({
                    trails: { ...s.trails, [did]: { agentName, agentType, entries: [genesis] } },
                })),
            addEntry: (did, entry) =>
                set((s) => {
                    const t = s.trails[did];
                    if (!t) return s;
                    return {
                        trails: { ...s.trails, [did]: { ...t, entries: [...t.entries, entry] } },
                    };
                }),
            importTrail: (did, entries) =>
                set((s) => ({
                    trails: {
                        ...s.trails,
                        [did]: {
                            agentName:
                                String(entries[0]?.wire.metadata.task_context?.agent_name ?? "imported agent"),
                            agentType: String(entries[0]?.wire.metadata.capabilities && (entries[0].wire.metadata.capabilities as Record<string, unknown>).agent_type || "imported"),
                            entries,
                        },
                    },
                })),
            removeTrail: (did) =>
                set((s) => {
                    const { [did]: _removed, ...rest } = s.trails;
                    void _removed;
                    return { trails: rest };
                }),
        }),
        { name: "sv_passport_trails" }
    )
);
