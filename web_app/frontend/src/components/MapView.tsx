import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Map, { MapRef, Source, Layer } from 'react-map-gl/maplibre';
import type { MapLayerMouseEvent } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';

import MaplibrePreload from '@/lib/maplibre-preload';
import { useVehiclesStore } from '@/store/useVehiclesStore';
import { useUIStore } from '@/store/useUIStore';
import { Vehicle, RoutePoint } from '@/types';
const INITIAL_VIEW_STATE = {
  longitude: 37.6173,
  latitude: 55.7558,
  zoom: 12,
  pitch: 0,
  bearing: 0
};

const MAP_STYLE_LIGHT = {
  version: 8 as const,
  sources: {
    'osm-tiles': {
      type: 'raster' as const,
      tiles: [
        'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png'
      ],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
      minzoom: 0
    }
  },
  layers: [
    {
      id: 'osm-tiles-layer',
      type: 'raster' as const,
      source: 'osm-tiles',
      minzoom: 0
    }
  ]
};

const MAP_STYLE_DARK = {
  version: 8 as const,
  sources: {
    'carto-dark': {
      type: 'raster' as const,
      tiles: [
        'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
        'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
        'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
      ],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors © CARTO',
      minzoom: 0
    }
  },
  layers: [
    {
      id: 'carto-dark-layer',
      type: 'raster' as const,
      source: 'carto-dark',
      minzoom: 0
    }
  ]
};

const EMPTY_FEATURE_COLLECTION = {
  type: 'FeatureCollection' as const,
  features: [] as any[]
};

export const MapView = () => {

  const selectedVehicle = useVehiclesStore((state: any) => state.selectedVehicle);
  const selectVehicle = useVehiclesStore((state: any) => state.selectVehicle);
  const darkMode = useUIStore((state: any) => state.darkMode);
  const showTrails = useUIStore((state: any) => state.showTrails);

  const vehiclesCoords = useVehiclesStore((state: any) => {
    const coords: string[] = [];
    state.vehicles.forEach((v: Vehicle, alias: string) => {
      coords.push(`${alias}:${v.latitude.toFixed(6)},${v.longitude.toFixed(6)}`);
    });
    return coords.join('|');
  });

  const trailsSize = useVehiclesStore((state: any) => state.trails.size);
  const trailsKeys = useVehiclesStore((state: any) => Array.from(state.trails.keys()).join(','));
  const trailsLastPoints = useVehiclesStore((state: any) => {
    const lastPoints: string[] = [];
    state.trails.forEach((path: RoutePoint[], alias: string) => {
      if (path && path.length > 0) {
        const last = path[path.length - 1];
        lastPoints.push(`${alias}:${last.latitude.toFixed(4)},${last.longitude.toFixed(4)}`);
      }
    });
    return lastPoints.join('|');
  });

  const trailsLengths = useVehiclesStore((state: any) => {
    const lengths: string[] = [];
    state.trails.forEach((path: RoutePoint[], alias: string) => {
      lengths.push(`${alias}:${path?.length || 0}`);
    });
    return lengths.join('|');
  });

  const mapRef = useRef<MapRef>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const vehicles: Vehicle[] = useMemo(() => {

    const state = useVehiclesStore.getState();
    return Array.from(state.vehicles.values()) as Vehicle[];
  }, [vehiclesCoords]);

  useEffect(() => {
    if (!containerRef.current) return;

    const updateDimensions = () => {
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const width = Math.max(rect.width || containerRef.current.offsetWidth, 1);
        const height = Math.max(rect.height || containerRef.current.offsetHeight, 1);
        
        if (width > 0 && height > 0) {
          setDimensions({ width, height });
        }
      }
    };

    const timeoutId = setTimeout(updateDimensions, 100);
    const observer = new ResizeObserver(updateDimensions);
    observer.observe(containerRef.current);

    return () => {
      clearTimeout(timeoutId);
      observer.disconnect();
    };
  }, []);

  const lastSelectedVehicleRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!mapRef.current) return;

    if (selectedVehicle) {
      followSelectedVehicleRef.current = true;
      const state = useVehiclesStore.getState();
      const vehicle = state.vehicles.get(selectedVehicle) as Vehicle | undefined;
      if (vehicle) {
        mapRef.current.flyTo({
          center: [vehicle.longitude, vehicle.latitude],
          zoom: Math.max(mapRef.current.getZoom(), 15),
          duration: 800
        });
        lastSelectedVehicleRef.current = selectedVehicle;
        lastTrackedPositionRef.current = {
          alias: vehicle.alias,
          longitude: vehicle.longitude,
          latitude: vehicle.latitude
        };
      }
    } else {
      lastSelectedVehicleRef.current = undefined;
      followSelectedVehicleRef.current = false;
      lastTrackedPositionRef.current = null;
    }
  }, [selectedVehicle]);

  useEffect(() => {
    if (!selectedVehicle || !mapRef.current) return;
    if (!followSelectedVehicleRef.current) return;

    const vehicle = vehicles.find((v: Vehicle) => v.alias === selectedVehicle);
    if (!vehicle) return;

    const lastPosition = lastTrackedPositionRef.current;
    const hasMoved =
      !lastPosition ||
      lastPosition.longitude !== vehicle.longitude ||
      lastPosition.latitude !== vehicle.latitude;

    if (!hasMoved) {
      return;
    }

    lastTrackedPositionRef.current = {
      alias: vehicle.alias,
      longitude: vehicle.longitude,
      latitude: vehicle.latitude
    };

    mapRef.current.easeTo({
      center: [vehicle.longitude, vehicle.latitude],
      duration: 500,
      zoom: Math.max(mapRef.current.getZoom(), 15)
    });
  }, [vehicles, selectedVehicle]);

  const rafRef = useRef<number | null>(null);
  const isMapMovingRef = useRef(false);
  const selectedVehicleRef = useRef<string | null>(null);
  const isUpdatingRef = useRef(false);
  const lastUpdateTimeRef = useRef<number>(0);
  const UPDATE_THROTTLE_MS = 100;
  const followSelectedVehicleRef = useRef(true);
  const lastTrackedPositionRef = useRef<{ alias: string; longitude: number; latitude: number } | null>(null);
  const lastShowTrailsRef = useRef<boolean | null>(null);
  const preloadInstanceRef = useRef<any>(null);

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current.getMap();
    if (!map) return;

    const handleMoveStart = (event: any) => {
      isMapMovingRef.current = true;
      if (event?.originalEvent) {
        followSelectedVehicleRef.current = false;
      }
    };

    const handleMoveEnd = () => {
      isMapMovingRef.current = false;
    };

    map.on('movestart', handleMoveStart);
    map.on('moveend', handleMoveEnd);
    map.on('zoomstart', handleMoveStart);
    map.on('zoomend', handleMoveEnd);

    return () => {
      map.off('movestart', handleMoveStart);
      map.off('moveend', handleMoveEnd);
      map.off('zoomstart', handleMoveStart);
      map.off('zoomend', handleMoveEnd);
    };
  }, []);

  useEffect(() => {
    const setupUpdates = () => {
      if (!mapRef.current) {
        console.log('[MapView] mapRef.current is null, retrying...');
        setTimeout(setupUpdates, 100);
        return;
      }

      const map = mapRef.current.getMap();
      if (!map) {
        console.log('[MapView] map is null, retrying...');
        setTimeout(setupUpdates, 100);
        return;
      }

    const updateData = () => {
      const now = Date.now();
      
      if (now - lastUpdateTimeRef.current < UPDATE_THROTTLE_MS) {
        rafRef.current = requestAnimationFrame(updateData);
        return;
      }

      if (isMapMovingRef.current) {
        rafRef.current = requestAnimationFrame(updateData);
        return;
      }

      if (!map.isStyleLoaded()) {
        rafRef.current = requestAnimationFrame(updateData);
        return;
      }

      if (isUpdatingRef.current) {
        rafRef.current = requestAnimationFrame(updateData);
        return;
      }

      try {
        const vehiclesSource = map.getSource('vehicles-source') as any;
        const trailsSource = map.getSource('trails-source') as any;

        if (!vehiclesSource || !trailsSource) {
          rafRef.current = requestAnimationFrame(updateData);
          return;
        }

        isUpdatingRef.current = true;
        lastUpdateTimeRef.current = now;

        const state = useVehiclesStore.getState();
        const uiState = useUIStore.getState();
        const currentSelectedVehicle = state.selectedVehicle || null;
        const currentVehicles = Array.from(state.vehicles.values()) as Vehicle[];
        const currentTrails = state.trails;
        const shouldShowTrails = uiState.showTrails;

        if (vehiclesSource.type === 'geojson') {
          const vehiclesGeoJSON = {
            type: 'FeatureCollection' as const,
            features: currentVehicles.map((v: Vehicle) => ({
              type: 'Feature' as const,
              properties: {
                alias: v.alias,
                selected: v.alias === currentSelectedVehicle
              },
              geometry: {
                type: 'Point' as const,
                coordinates: [v.longitude, v.latitude]
              }
            }))
          };
          
          try {
            vehiclesSource.setData(vehiclesGeoJSON);
            selectedVehicleRef.current = currentSelectedVehicle;
          } catch (error) {
            console.error('[MapView] Error setting vehicles data:', error);
          }
        }

        if (trailsSource.type === 'geojson') {
          if (!shouldShowTrails) {
            if (lastShowTrailsRef.current !== false) {
              try {
                trailsSource.setData(EMPTY_FEATURE_COLLECTION);
              } catch (error) {
                console.error('[MapView] Error clearing trails data:', error);
              }
            }
          } else {
            const features: any[] = [];
            
            currentTrails.forEach((path: RoutePoint[], alias: string) => {
              if (!path || path.length < 2) return;
              
              const validCoordinates = path
                .filter((p: RoutePoint) => 
                  p && 
                  typeof p.longitude === 'number' && 
                  typeof p.latitude === 'number' &&
                  !isNaN(p.longitude) && 
                  !isNaN(p.latitude) &&
                  isFinite(p.longitude) && 
                  isFinite(p.latitude)
                )
                .map((p: RoutePoint) => [p.longitude, p.latitude]);

              if (validCoordinates.length >= 2) {
                features.push({
                  type: 'Feature' as const,
                  properties: {
                    alias: alias,
                    selected: alias === currentSelectedVehicle
                  },
                  geometry: {
                    type: 'LineString' as const,
                    coordinates: validCoordinates
                  }
                });
              }
            });
            
            const trailsGeoJSON = {
              type: 'FeatureCollection' as const,
              features
            };
            
            try {
              trailsSource.setData(trailsGeoJSON);
            } catch (error) {
              console.error('[MapView] Error setting trails data:', error);
            }
          }

          lastShowTrailsRef.current = shouldShowTrails;
        }
      } catch (error) {
        console.error('[MapView] Error updating map sources:', error);
      } finally {
        isUpdatingRef.current = false;
        rafRef.current = requestAnimationFrame(updateData);
      }
    };

    const startUpdates = () => {
      const checkAndStart = () => {
        const vehiclesSource = map.getSource('vehicles-source');
        const trailsSource = map.getSource('trails-source');
        
        if (vehiclesSource && trailsSource) {
          rafRef.current = requestAnimationFrame(updateData);
        } else {
          setTimeout(checkAndStart, 50);
        }
      };
      
      checkAndStart();
    };

    const initPreload = () => {
      if (!preloadInstanceRef.current) {
        try {
          preloadInstanceRef.current = new MaplibrePreload(map, {
            async: true,
            burstLimit: 250,
            useTile: true
          });
          console.log('[MapView] MaplibrePreload plugin initialized');
        } catch (error) {
          console.error('[MapView] Error initializing MaplibrePreload:', error);
        }
      }
    };

    if (map.isStyleLoaded()) {
      startUpdates();
      initPreload();
    } else {
      const handleLoad = () => {
        startUpdates();
        initPreload();
      };
      map.once('load', handleLoad);
    }
    };

    const timeoutId = setTimeout(setupUpdates, 100);

    return () => {
      clearTimeout(timeoutId);
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (preloadInstanceRef.current) {
        preloadInstanceRef.current = null;
      }
    };
  }, []);

  const mapStyle = useMemo(() => {
    return darkMode ? MAP_STYLE_DARK : MAP_STYLE_LIGHT;
  }, [darkMode]);

  useEffect(() => {
    if (!mapRef.current) return;
    
    const map = mapRef.current.getMap();
    if (!map) return;

    if (!map.isStyleLoaded()) {
      const handleLoad = () => {
        const center = map.getCenter();
        const zoom = map.getZoom();
        const bearing = map.getBearing();
        const pitch = map.getPitch();

        map.setStyle(mapStyle);

        map.once('style.load', () => {
          map.setCenter(center);
          map.setZoom(zoom);
          map.setBearing(bearing);
          map.setPitch(pitch);
        });
      };
      map.once('load', handleLoad);
      return;
    }

    const center = map.getCenter();
    const zoom = map.getZoom();
    const bearing = map.getBearing();
    const pitch = map.getPitch();

    map.setStyle(mapStyle);

    map.once('style.load', () => {
      map.setCenter(center);
      map.setZoom(zoom);
      map.setBearing(bearing);
      map.setPitch(pitch);
    });
  }, [mapStyle, darkMode]);

  const handleMapClick = useCallback((e: MapLayerMouseEvent) => {
    if (mapRef.current) {
      const features = mapRef.current.queryRenderedFeatures(e.point);
      const vehicleFeature = features?.find((f: any) => f.layer?.id === 'vehicles-layer');
      if (vehicleFeature?.properties?.alias) {
        const clickedAlias = vehicleFeature.properties.alias;
        if (selectedVehicle === clickedAlias) {
          selectVehicle(undefined);
        } else {
          selectVehicle(clickedAlias);
        }
      }
    }
  }, [selectVehicle, selectedVehicle]);

  if (dimensions.width === 0 || dimensions.height === 0) {
    return (
      <div ref={containerRef} className="map-wrapper">
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center', 
          height: '100%',
          width: '100%',
          color: '#666'
        }}>
          Загрузка карты...
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="map-wrapper">
      <Map
        ref={mapRef}
        initialViewState={INITIAL_VIEW_STATE}
        style={{ width: dimensions.width, height: dimensions.height }}
        mapStyle={mapStyle}
        minZoom={0}
        reuseMaps
        antialias={true}
        renderWorldCopies={false}
        maxPitch={0}
        doubleClickZoom={true}
        touchZoomRotate={true}
        dragRotate={false}
        keyboard={true}
        boxZoom={true}
        scrollZoom={true}
        onClick={handleMapClick}
        interactiveLayerIds={['vehicles-layer']}
        cursor="pointer"
      >
        <Source id="trails-source" type="geojson" data={{ type: 'FeatureCollection', features: [] }}>
          <Layer
            id="trails-layer"
            type="line"
            layout={{
              'line-join': 'round',
              'line-cap': 'round',
              'visibility': showTrails ? 'visible' : 'none'
            }}
            paint={{
              'line-color': [
                'case',
                ['get', 'selected'],
                'rgb(231, 76, 60)',
                'rgb(52, 152, 219)'
              ],
              'line-width': [
                'case',
                ['get', 'selected'],
                4,
                3
              ],
              'line-opacity': 0.8
            }}
          />
        </Source>

        <Source id="vehicles-source" type="geojson" data={{ type: 'FeatureCollection', features: [] }}>
          <Layer
            id="vehicles-layer"
            type="circle"
            paint={{
              'circle-radius': [
                'case',
                ['get', 'selected'],
                12,
                8
              ],
              'circle-color': [
                'case',
                ['get', 'selected'],
                'rgb(231, 76, 60)',
                'rgb(52, 152, 219)'
              ],
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
              'circle-opacity': 1
            }}
          />
        </Source>
      </Map>
    </div>
  );
};
