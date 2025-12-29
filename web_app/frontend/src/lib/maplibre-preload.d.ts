declare module '@/lib/maplibre-preload' {
  interface MaplibrePreloadOptions {
    progressCallback?: (data: { loaded: number; total: number; failed: number }) => void;
    async?: boolean;
    burstLimit?: number;
    useTile?: boolean;
  }

  class MaplibrePreload {
    constructor(map: any, options?: MaplibrePreloadOptions);
  }

  export default MaplibrePreload;
}

