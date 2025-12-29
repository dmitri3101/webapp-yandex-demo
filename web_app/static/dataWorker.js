const DEFAULT_CONFIG = {
    interval: 750,
    maxInterval: 4000,
    limit: 1000,
    offset: 0
};

let running = false;
let currentInterval = DEFAULT_CONFIG.interval;
let config = { ...DEFAULT_CONFIG };

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function poll() {
    running = true;
    while (running) {
        const start = performance.now();
        try {
            const response = await fetch(`/api/vehicles?limit=${config.limit}&offset=${config.offset}`, {
                cache: 'no-store'
            });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const data = await response.json();
            self.postMessage({
                type: 'vehicles',
                payload: {
                    vehicles: data.vehicles || [],
                    timestamp: Date.now()
                }
            });
            currentInterval = config.interval;
        } catch (error) {
            self.postMessage({
                type: 'error',
                error: error?.message || 'unknown_error'
            });
            currentInterval = Math.min(currentInterval * 2, config.maxInterval);
        }
        const elapsed = performance.now() - start;
        const delay = Math.max(0, currentInterval - elapsed);
        await sleep(delay);
    }
}

self.onmessage = (event) => {
    const { type, payload } = event.data || {};
    if (type === 'start') {
        config = { ...DEFAULT_CONFIG, ...(payload || {}) };
        if (!running) {
            poll();
        }
    } else if (type === 'stop') {
        running = false;
    } else if (type === 'config') {
        config = { ...config, ...(payload || {}) };
    }
};

