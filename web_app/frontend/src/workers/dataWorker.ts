const DEFAULT_CONFIG = {
  interval: 750,
  maxInterval: 4000,
  limit: 1000,
  offset: 0
};

type Config = typeof DEFAULT_CONFIG;

let running = false;
let config: Config = { ...DEFAULT_CONFIG };
let currentInterval = config.interval;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchVehicles = async () => {
  const url = `/api/vehicles?limit=${config.limit}&offset=${config.offset}&_=${Date.now()}`;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
};

const loop = async () => {
  running = true;
  while (running) {
    const start = performance.now();
    try {
      const data = await fetchVehicles();
      (self as unknown as Worker).postMessage({
        type: 'vehicles',
        payload: { vehicles: data?.vehicles ?? [], timestamp: Date.now() }
      });
      currentInterval = config.interval;
    } catch (error) {
      (self as unknown as Worker).postMessage({
        type: 'error',
        error: error instanceof Error ? error.message : 'unknown_error'
      });
      currentInterval = Math.min(currentInterval * 2, config.maxInterval);
    }
    const elapsed = performance.now() - start;
    const delay = Math.max(0, currentInterval - elapsed);
    await sleep(delay);
  }
};

self.onmessage = (event: MessageEvent) => {
  const { type, payload } = event.data ?? {};
  if (type === 'start') {
    config = { ...DEFAULT_CONFIG, ...(payload ?? {}) };
    if (!running) {
      loop();
    }
  } else if (type === 'stop') {
    running = false;
  } else if (type === 'config') {
    config = { ...config, ...(payload ?? {}) };
  }
};

