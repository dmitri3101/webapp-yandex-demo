import { create } from 'zustand';
import type { Vehicle, RoutePoint, VehicleState } from '@/types';

type VehicleMap = Map<string, Vehicle>;
type TrailMap = Map<string, RoutePoint[]>;

interface InternalState extends VehicleState {
  stationInstances: Map<number, Map<string, { lat: number; lon: number }>>;
  vehicleLastSeen: Map<string, number>;
  lastTimestamps: Map<string, number>;
  routeMemoryMs: number;
  routeGapThresholdSeconds: number;
}

interface Actions {
  setConnectionStatus(status: VehicleState['connectionStatus']): void;
  upsertVehicles(rawVehicles: any[]): void;
  selectVehicle(alias?: string): void;
  clear(): void;
  cleanupInactiveVehicles(): void;
}

const routeMemoryMs = 20000;
const routeGapThresholdSeconds = 15;
const duplicateMergeThreshold = 30;
const maxTrailPoints = 120;
const vehicleTimeoutMs = 10000;

const toRadians = (value: number) => (value * Math.PI) / 180;
const calculateDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const normalizeVehicles = (vehicles: any[]): Omit<Vehicle, 'alias' | 'station_label'>[] => {
  const now = Math.floor(Date.now() / 1000);
  return (vehicles || [])
    .map((vehicle = {}) => ({
      station_id: Number(vehicle.station_id),
      latitude: Number(vehicle.latitude),
      longitude: Number(vehicle.longitude),
      altitude: Number(vehicle.altitude) || 0,
      speed: Number(vehicle.speed) || 0,
      heading: Number(vehicle.heading) || 0,
      timestamp: Number(vehicle.timestamp) || now
    }))
    .filter(
      (vehicle) =>
        Number.isFinite(vehicle.station_id) &&
        Number.isFinite(vehicle.latitude) &&
        Number.isFinite(vehicle.longitude)
    )
    .sort((a, b) => {
      if (a.station_id !== b.station_id) {
        return a.station_id - b.station_id;
      }
      return a.timestamp - b.timestamp;
    });
};

const groupByStation = (vehicles: Omit<Vehicle, 'alias' | 'station_label'>[]) => {
  const grouped = new Map<number, Omit<Vehicle, 'alias' | 'station_label'>[]>();
  vehicles.forEach((vehicle) => {
    if (!grouped.has(vehicle.station_id)) {
      grouped.set(vehicle.station_id, []);
    }
    grouped.get(vehicle.station_id)!.push(vehicle);
  });
  return grouped;
};

const formatLabel = (stationId: number, alias: string) => {
  if (alias.includes('#')) {
    const [, suffix] = alias.split('#');
    return `ТС #${stationId} · дубликат ${suffix}`;
  }
  return `ТС #${stationId}`;
};

const generateAlias = (
  stationId: number,
  instanceMap: Map<string, { lat: number; lon: number }>
): string => {
  let suffix = 1;
  while (true) {
    const alias = suffix === 1 ? `${stationId}` : `${stationId}#${suffix}`;
    if (!instanceMap.has(alias)) {
      return alias;
    }
    suffix += 1;
  }
};

export const useVehiclesStore = create<InternalState & Actions>((set, get) => ({
  vehicles: new Map(),
  trails: new Map(),
  selectedVehicle: undefined,
  connectionStatus: 'disconnected',
  stationInstances: new Map(),
  vehicleLastSeen: new Map(),
  lastTimestamps: new Map(),
  routeMemoryMs,
  routeGapThresholdSeconds,

  setConnectionStatus(status) {
    set({ connectionStatus: status });
  },

  selectVehicle(alias) {
    set({ selectedVehicle: alias });
  },

  clear() {
    set({
      vehicles: new Map(),
      trails: new Map(),
      selectedVehicle: undefined,
      stationInstances: new Map(),
      vehicleLastSeen: new Map(),
      lastTimestamps: new Map()
    });
  },

  cleanupInactiveVehicles() {
    const state = get();
    const now = Date.now();
    const vehicles = new Map(state.vehicles);
    const trails = new Map(state.trails);
    const stationInstances = new Map(state.stationInstances);
    const vehicleLastSeen = new Map(state.vehicleLastSeen);
    const lastTimestamps = new Map(state.lastTimestamps);
    const selectedVehicle = state.selectedVehicle;

    const aliasesToDelete: string[] = [];
    const debugInfo: Array<{alias: string, lastSeen: number | undefined, timeSinceLastSeen: number, willDelete: boolean}> = [];

    vehicles.forEach((vehicle, alias) => {
      const v = vehicle as Vehicle;
      const lastSeen = vehicleLastSeen.get(alias) as number | undefined;

      if (!lastSeen) {
        console.log(`[Store] Cleanup: ${alias} - no lastSeen, skipping`);
        return;
      }

      const timeSinceLastSeen = now - lastSeen;

      let vehicleTimestampMs = 0;
      if (v.timestamp) {

        vehicleTimestampMs = v.timestamp < 1e12 ? v.timestamp * 1000 : v.timestamp;
      }
      const timeSinceVehicleTimestamp = vehicleTimestampMs > 0 ? now - vehicleTimestampMs : Infinity;

      const shouldDelete = timeSinceLastSeen > vehicleTimeoutMs + 100 &&
                          (vehicleTimestampMs === 0 || timeSinceVehicleTimestamp > vehicleTimeoutMs + 100);

      debugInfo.push({
        alias,
        lastSeen,
        timeSinceLastSeen,
        willDelete: shouldDelete
      });

      if (shouldDelete) {
        console.log(`[Store] Cleanup: ${alias} (station_id: ${v.station_id}) - will delete (lastSeen: ${timeSinceLastSeen}ms, timestamp: ${timeSinceVehicleTimestamp}ms, both > ${vehicleTimeoutMs + 100}ms)`);
        aliasesToDelete.push(alias);
      } else {
        console.log(`[Store] Cleanup: ${alias} (station_id: ${v.station_id}) - OK (lastSeen: ${timeSinceLastSeen}ms, timestamp: ${timeSinceVehicleTimestamp}ms)`);
      }
    });

    if (vehicles.size > 0) {
      console.log(`[Store] Cleanup check: ${vehicles.size} vehicles, ${aliasesToDelete.length} to delete`);
      if (debugInfo.length > 0) {
        console.log(`[Store] Cleanup details:`, debugInfo);
      }
    }

    if (aliasesToDelete.length > 0) {
      aliasesToDelete.forEach(alias => {
        vehicles.delete(alias);
        trails.delete(alias);
        vehicleLastSeen.delete(alias);
        lastTimestamps.delete(alias);

        stationInstances.forEach((instanceMap, stationId) => {
          instanceMap.delete(alias);
          if (instanceMap.size === 0) {
            stationInstances.delete(stationId);
          }
        });
      });

      const newSelectedVehicle = aliasesToDelete.includes(selectedVehicle || '')
        ? undefined
        : selectedVehicle;

      set({
        vehicles,
        trails,
        stationInstances,
        vehicleLastSeen,
        lastTimestamps,
        selectedVehicle: newSelectedVehicle
      });

      console.log(`[Store] Cleaned up ${aliasesToDelete.length} inactive vehicles: ${aliasesToDelete.join(', ')}`);
      if (aliasesToDelete.length > 0) {
        console.log(`[Store] Remaining vehicles after cleanup: ${Array.from(vehicles.keys()).join(', ')}`);
      }
    } else {
      console.log(`[Store] Cleanup: no vehicles to delete (${vehicles.size} active vehicles)`);
    }
  },

  upsertVehicles(rawVehicles) {
    const state = get();
    const normalized = normalizeVehicles(rawVehicles);
    const grouped = groupByStation(normalized);
    const vehicles: VehicleMap = new Map(state.vehicles);
    const trails: TrailMap = new Map(state.trails);
    const stationInstances = new Map(state.stationInstances);
    const vehicleLastSeen = new Map(state.vehicleLastSeen);
    const lastTimestamps = new Map(state.lastTimestamps);
    const now = Date.now();

    grouped.forEach((stationVehicles, stationId) => {
      const instanceMap =
        stationInstances.get(stationId) || new Map<string, { lat: number; lon: number }>();
      const usedAliases = new Set<string>();

      const preservedTrailsByAlias = new Map<string, RoutePoint[]>();
      const preservedTrailsByStationId = new Map<number, RoutePoint[]>();
      instanceMap.forEach((_, alias) => {
        const trail = trails.get(alias);
        if (trail && trail.length > 0) {
          preservedTrailsByAlias.set(alias, trail);

          const vehicle = vehicles.get(alias);
          if (vehicle) {
            const existing = preservedTrailsByStationId.get(vehicle.station_id);
            if (!existing || trail.length > existing.length) {
              preservedTrailsByStationId.set(vehicle.station_id, trail);
            }
          }
        }
      });

      stationVehicles.forEach((vehicle) => {
        let alias: string | null = null;
        let minDistance = Number.POSITIVE_INFINITY;
        let bestAliasWithTrail: string | null = null;
        let bestTrailLength = 0;

        instanceMap.forEach((info, existingAlias) => {
          if (usedAliases.has(existingAlias)) {
            return;
          }

          const existingVehicle = vehicles.get(existingAlias);
          if (existingVehicle && existingVehicle.station_id === vehicle.station_id) {
            const distance = calculateDistanceMeters(
              info.lat,
              info.lon,
              vehicle.latitude,
              vehicle.longitude
            );

          const trail = trails.get(existingAlias);
          if (trail && trail.length > bestTrailLength) {
            bestAliasWithTrail = existingAlias;
            bestTrailLength = trail.length;
          }

          if (distance < minDistance) {
            alias = existingAlias;
            minDistance = distance;
          }
          }
        });

        if (bestAliasWithTrail && bestTrailLength > 0) {
          alias = bestAliasWithTrail;
        } else if (!alias) {

          alias = generateAlias(stationId, instanceMap);
        }
        usedAliases.add(alias);
        instanceMap.set(alias, { lat: vehicle.latitude, lon: vehicle.longitude });

        const enriched: Vehicle = {
          ...vehicle,
          alias,
          station_label: formatLabel(stationId, alias)
        };

        vehicles.set(alias, enriched);

        const lastSeen = vehicleLastSeen.get(alias) || 0;
        const lastTimestamp = lastTimestamps.get(alias);
        const timeSinceLastUpdate = lastSeen > 0 ? now - lastSeen : 0;

        if (vehicle.timestamp) {
          lastTimestamps.set(alias, vehicle.timestamp);
        }
        vehicleLastSeen.set(alias, now);

        if (timeSinceLastUpdate > 5000) {
          console.log(`[Store] Upsert: ${alias} (station_id: ${vehicle.station_id}) - updated after ${timeSinceLastUpdate}ms gap`);
        }

        let existingTrail = trails.get(alias);

        if (!existingTrail || existingTrail.length === 0) {

          existingTrail = preservedTrailsByAlias.get(alias) || [];

          if (existingTrail.length === 0) {
            const stationTrail = preservedTrailsByStationId.get(vehicle.station_id);
            if (stationTrail && stationTrail.length > 0) {
              existingTrail = [...stationTrail];
            }
          }
        }

        let shouldClearTrail = false;
        let clearReason = '';

        if (existingTrail.length > 0) {

          if (vehicle.timestamp && lastTimestamp) {
            const gapSeconds = Math.abs(vehicle.timestamp - lastTimestamp);
            if (gapSeconds > routeGapThresholdSeconds) {
              shouldClearTrail = true;
              clearReason = `gap too large (${gapSeconds}s > ${routeGapThresholdSeconds}s)`;
              console.log(`[Store] Will clear trail for ${alias}: ${clearReason}`);
            }
          }
        }

        if (shouldClearTrail) {
          existingTrail = [];
          console.log(`[Store] Cleared trail for ${alias}: ${clearReason}`);
        }

        const shouldAddPoint = existingTrail.length === 0 ||
          existingTrail[existingTrail.length - 1].latitude !== vehicle.latitude ||
          existingTrail[existingTrail.length - 1].longitude !== vehicle.longitude;

        if (shouldAddPoint) {
          existingTrail.push({
            latitude: vehicle.latitude,
            longitude: vehicle.longitude,
            timestamp: vehicle.timestamp
          });
          const updatedTrail = existingTrail.slice(-maxTrailPoints);
          trails.set(alias, updatedTrail);
          console.log(`[Store] Trail: ${alias} - added point (lat: ${vehicle.latitude}, lon: ${vehicle.longitude}), trail length: ${updatedTrail.length}`);
        } else {

          if (existingTrail.length > 0 && vehicle.timestamp) {
            existingTrail[existingTrail.length - 1].timestamp = vehicle.timestamp;
            trails.set(alias, existingTrail);
            console.log(`[Store] Trail: ${alias} - updated timestamp (same coordinates), trail length: ${existingTrail.length}`);
          }
        }
      });

      const trailsByStationId = new Map<number, RoutePoint[]>();
      const aliasesToDelete: string[] = [];
      instanceMap.forEach((_, alias) => {
        if (!usedAliases.has(alias)) {

          const vehicle = vehicles.get(alias);
          const trail = trails.get(alias);
          if (vehicle && trail && trail.length > 0) {

            const existingTrail = trailsByStationId.get(vehicle.station_id);
            if (!existingTrail || trail.length > existingTrail.length) {
              trailsByStationId.set(vehicle.station_id, trail);
            }
          }
          aliasesToDelete.push(alias);
        }
      });

      aliasesToDelete.forEach(alias => {
        instanceMap.delete(alias);
        vehicles.delete(alias);
        trails.delete(alias);
        vehicleLastSeen.delete(alias);
        lastTimestamps.delete(alias);
      });

      if (trailsByStationId.size > 0) {
        stationVehicles.forEach((vehicle) => {

          let vehicleAlias: string | undefined;
          for (const [a, v] of vehicles.entries()) {
            if (v.station_id === vehicle.station_id &&
                Math.abs(v.latitude - vehicle.latitude) < 0.0001 &&
                Math.abs(v.longitude - vehicle.longitude) < 0.0001) {
              vehicleAlias = a;
              break;
            }
          }

          if (vehicleAlias) {
            const currentTrail = trails.get(vehicleAlias);

            const preservedTrail = trailsByStationId.get(vehicle.station_id);
            if (preservedTrail && preservedTrail.length > 0) {
              if (!currentTrail || currentTrail.length < preservedTrail.length) {

                const mergedTrail = currentTrail && currentTrail.length > 0
                  ? [...preservedTrail, ...currentTrail].slice(-maxTrailPoints)
                  : [...preservedTrail];
                trails.set(vehicleAlias, mergedTrail);
              }
            }
          }
        });
      }

      stationInstances.set(stationId, instanceMap);
    });

    const currentState = get();

    const vehiclesChanged = currentState.vehicles.size !== vehicles.size ||
      Array.from(currentState.vehicles.keys()).some(key => !vehicles.has(key)) ||
      Array.from(vehicles.keys()).some(key => !currentState.vehicles.has(key)) ||

      Array.from(vehicles.keys()).some(key => {
        const current = currentState.vehicles.get(key);
        const updated = vehicles.get(key);
        if (!current || !updated) return false;
        return current.latitude !== updated.latitude || current.longitude !== updated.longitude;
      });

    const trailsChanged = trails.size !== currentState.trails.size ||
      Array.from(trails.keys()).some(key => {
        const currentTrail = currentState.trails.get(key);
        const newTrail = trails.get(key);
        if (!currentTrail || !newTrail) return true;
        if (currentTrail.length !== newTrail.length) return true;

        const lastCurrent = currentTrail[currentTrail.length - 1];
        const lastNew = newTrail[newTrail.length - 1];
        if (!lastCurrent || !lastNew) return true;

        return lastCurrent.latitude !== lastNew.latitude ||
               lastCurrent.longitude !== lastNew.longitude ||
               lastCurrent.timestamp !== lastNew.timestamp;
      });

    let updatedSelectedVehicle = currentState.selectedVehicle;

    if (updatedSelectedVehicle && !vehicles.has(updatedSelectedVehicle)) {

      const selectedVehicleData = currentState.vehicles.get(updatedSelectedVehicle);
      if (selectedVehicleData) {
        const stationId = selectedVehicleData.station_id;

        for (const [newAlias, newVehicle] of vehicles.entries()) {
          if (newVehicle.station_id === stationId) {
            updatedSelectedVehicle = newAlias;
            break;
          }
        }

        if (!vehicles.has(updatedSelectedVehicle)) {
          updatedSelectedVehicle = undefined;
        }
      } else {
        updatedSelectedVehicle = undefined;
      }
    }

    const metadataChanged =
      vehicleLastSeen.size !== currentState.vehicleLastSeen.size ||
      Array.from(vehicleLastSeen.keys()).some(key => {
        const current = currentState.vehicleLastSeen.get(key);
        const updated = vehicleLastSeen.get(key);
        return current !== updated;
      }) ||
      lastTimestamps.size !== currentState.lastTimestamps.size ||
      Array.from(lastTimestamps.keys()).some(key => {
        const current = currentState.lastTimestamps.get(key);
        const updated = lastTimestamps.get(key);
        return current !== updated;
      });

    if (vehiclesChanged || trailsChanged || updatedSelectedVehicle !== currentState.selectedVehicle || metadataChanged) {
      set({
        vehicles,
        trails,
        stationInstances,
        vehicleLastSeen,
        lastTimestamps,
        selectedVehicle: updatedSelectedVehicle
      });

      if (metadataChanged && !vehiclesChanged && !trailsChanged) {
        console.log(`[Store] Upsert: metadata updated (lastSeen) for vehicles, no coordinate changes`);
      }
    }
  }
}));

