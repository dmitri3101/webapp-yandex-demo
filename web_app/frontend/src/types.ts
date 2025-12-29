export interface Vehicle {
  station_id: number;
  latitude: number;
  longitude: number;
  altitude: number;
  speed: number;
  heading: number;
  timestamp: number;
  alias: string;
  station_label: string;
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
  timestamp: number;
}

export interface VehicleState {
  vehicles: Map<string, Vehicle>;
  trails: Map<string, RoutePoint[]>;
  selectedVehicle?: string;
  connectionStatus: 'connected' | 'disconnected';
}

