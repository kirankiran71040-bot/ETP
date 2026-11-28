import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../api/client';

export interface PlantRecord {
  id: number;
  plant_code: string;
  industry_name: string;
  industry_category: string;
  industry_type: string;
  address: string;
  location: string;
  state_region: string;
  design_capacity_kld: number;
  planned_expansion_kld: number | null;
  actual_operating_capacity_kld: number | null;
  default_flow_unit: string;
  default_mass_unit: string;
  data_label: string;
  notes: string | null;
}

interface PlantContextValue {
  plants: PlantRecord[];
  activePlantId: number;
  activePlant: PlantRecord | null;
  setActivePlantId: (id: number) => void;
  refreshPlants: () => Promise<void>;
  loading: boolean;
}

const PlantContext = createContext<PlantContextValue>({
  plants: [],
  activePlantId: 1,
  activePlant: null,
  setActivePlantId: () => {},
  refreshPlants: async () => {},
  loading: true,
});

export function PlantProvider({ children }: { children: React.ReactNode }) {
  const [plants, setPlants] = useState<PlantRecord[]>([]);
  const [activePlantId, setActivePlantIdState] = useState<number>(1);
  const [loading, setLoading] = useState(true);

  const refreshPlants = async () => {
    try {
      const data = await apiFetch<{ plants: PlantRecord[] }>('/plants');
      setPlants(data.plants);
      if (data.plants.length > 0 && !data.plants.some((p) => p.id === activePlantId)) {
        setActivePlantIdState(data.plants[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshPlants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setActivePlantId = (id: number) => {
    setActivePlantIdState(id);
  };

  const activePlant = plants.find((p) => p.id === activePlantId) || plants[0] || null;

  return (
    <PlantContext.Provider
      value={{
        plants,
        activePlantId: activePlant?.id ?? activePlantId,
        activePlant,
        setActivePlantId,
        refreshPlants,
        loading,
      }}
    >
      {children}
    </PlantContext.Provider>
  );
}

export function usePlant() {
  return useContext(PlantContext);
}
