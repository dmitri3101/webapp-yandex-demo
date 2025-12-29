
class V2XMonitor {
    constructor() {
        this.map = null;
        this.vehicles = new Map();
        this.markers = new Map();
        this.trails = new Map();
        this.socket = null;
        this.isConnected = false;
        this.showTrails = true;
        this.showSpeed = true;
        this.vehicleLastSeen = new Map();
        this.lastVehicleTimestamp = new Map();
        this.stationInstances = new Map();
        this.aliasToStationId = new Map();
        this.routeMemoryMs = 20000;
        this.routeMemorySeconds = this.routeMemoryMs / 1000;
        this.routeGapThresholdSeconds = 15;
        this.fetchIntervalMs = 750;
        this.currentFetchDelay = this.fetchIntervalMs;
        this.maxTrailPoints = 100;
        this.duplicateMergeThreshold = 30;
        this.fetchTimer = null;
        this.dataWorker = null;
        this.workerReady = false;
        this.workerBackoffMs = this.fetchIntervalMs;
        this.latestVehicles = [];
        this.virtualListState = {
            scrollTop: 0,
            itemHeight: 120,
            overscan: 5,
            scheduled: false
        };
        this.debug = false;

        this.init();
    }

    init() {
        this.initMap();
        this.initSocket();
        this.initControls();
        this.initListVirtualization();
        this.registerLifecycleHooks();
        this.initDataPipeline();
    }

    registerLifecycleHooks() {
        window.addEventListener('beforeunload', () => {
            if (this.dataWorker) {
                this.dataWorker.postMessage({ type: 'stop' });
            }
            this.stopLegacyPolling();
        });
    }

    initMap() {

        const mapElement = document.getElementById('map');
        if (!mapElement) {
            console.error('❌ Элемент карты не найден!');
            return;
        }

        if (mapElement.offsetWidth === 0 || mapElement.offsetHeight === 0) {
            console.error('❌ Элемент карты не имеет размеров!');
            return;
        }

        try {

            this.map = L.map('map', { preferCanvas: true }).setView([55.7558, 37.6176], 13);

            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap contributors',
                maxZoom: 19
            }).addTo(this.map);

            this.trailRenderer = L.canvas({ padding: 0.5 });
            this.trailRenderer.addTo(this.map);

            this.vehicleGroup = L.layerGroup().addTo(this.map);

            this.hideUkraineFlag();

        } catch (error) {
            console.error('❌ Ошибка инициализации карты:', error);
        }
    }

    hideUkraineFlag() {

        const style = document.createElement('style');
        style.textContent = `
            .leaflet-attribution-flag {
                display: none !important;
            }
        `;
        document.head.appendChild(style);
    }

    initSocket() {

        this.isConnected = true;
        this.updateConnectionStatus();
    }

    initControls() {

        const showTrailsToggle = document.getElementById('show-trails');
        if (showTrailsToggle) {
            showTrailsToggle.addEventListener('change', (e) => {
            this.showTrails = e.target.checked;
            this.updateTrails();
        });
        }

        const showSpeedToggle = document.getElementById('show-speed');
        if (showSpeedToggle) {
            showSpeedToggle.addEventListener('change', (e) => {
            this.showSpeed = e.target.checked;
            this.updateMarkers();
        });
        }
    }

    initListVirtualization() {
        const container = document.getElementById('vehicles-list');
        if (!container) {
            return;
        }
        container.addEventListener('scroll', () => {
            this.virtualListState.scrollTop = container.scrollTop;
            this.scheduleListRender();
        });
        window.addEventListener('resize', () => this.scheduleListRender());
    }

    initDataPipeline() {
        if (window.Worker) {
            try {
                this.dataWorker = new Worker('/static/dataWorker.js');
                this.dataWorker.onmessage = (event) => this.handleWorkerMessage(event.data);
                this.dataWorker.postMessage({
                    type: 'start',
                    payload: {
                        interval: this.fetchIntervalMs,
                        limit: 1000,
                        maxInterval: 4000
                    }
                });
                this.workerReady = true;
                return;
            } catch (error) {
                console.warn('Web Worker initialization failed, falling back to legacy polling', error);
            }
        }
        this.startLegacyPolling();
    }

    startLegacyPolling() {
        if (this.fetchTimer) {
            clearTimeout(this.fetchTimer);
        }
        const poll = async () => {
            await this.fetchVehicles();
            this.fetchTimer = setTimeout(poll, this.currentFetchDelay);
        };
        poll();
    }

    stopLegacyPolling() {
        if (this.fetchTimer) {
            clearTimeout(this.fetchTimer);
            this.fetchTimer = null;
        }
    }

    recycleDataPipeline() {
        if (this.dataWorker) {
            this.dataWorker.terminate();
            this.dataWorker = null;
        }
        this.workerReady = false;
        this.startLegacyPolling();
    }

    startDataFetch() {
        if (this.fetchTimer) {
            clearTimeout(this.fetchTimer);
        }

        const poll = async () => {
            await this.fetchVehicles();
            this.fetchTimer = setTimeout(poll, this.currentFetchDelay);
        };

        poll();
    }

    async fetchVehicles(limit = 1000, offset = 0) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);

        try {
            const response = await fetch(`/api/vehicles?limit=${limit}&offset=${offset}`, {
                cache: 'no-store',
                signal: controller.signal
            });

            if (!response.ok) {
                throw new Error(`HTTP error ${response.status}`);
            }

            const data = await response.json();
            const normalizedVehicles = this.normalizeVehicles(data.vehicles || []);

            this.applyVehicles(normalizedVehicles);
            const activeVehicles = this.getActiveVehicles();
            this.updateVehiclesList(activeVehicles);
            this.updateStats(activeVehicles);

            this.isConnected = true;
            this.updateConnectionStatus();
            this.currentFetchDelay = this.fetchIntervalMs;
        } catch (error) {
            if (error.name !== 'AbortError') {
            console.error('❌ Ошибка получения данных:', error);
            }
            this.isConnected = false;
            this.updateConnectionStatus();
            this.currentFetchDelay = Math.min(this.fetchIntervalMs * 4, this.currentFetchDelay * 2);
            this.removeStaleVehicles();
        } finally {
            clearTimeout(timeoutId);
        }
    }

    handleWorkerMessage(message) {
        if (!message || typeof message !== 'object') {
            return;
        }
        if (message.type === 'vehicles') {
            try {
                const normalizedVehicles = this.normalizeVehicles(message.payload.vehicles || []);
                this.applyVehicles(normalizedVehicles);
                const activeVehicles = this.getActiveVehicles();
                this.updateVehiclesList(activeVehicles);
                this.updateStats(activeVehicles);
                this.isConnected = true;
                this.updateConnectionStatus();
                this.workerBackoffMs = this.fetchIntervalMs;
            } catch (error) {
                console.error('Ошибка обработки данных из worker:', error);
            }
        } else if (message.type === 'error') {
            this.isConnected = false;
            this.updateConnectionStatus();
            this.workerBackoffMs = Math.min(this.workerBackoffMs * 2, 4000);
        }
    }

    normalizeVehicles(vehicles) {
        const nowSeconds = Math.floor(Date.now() / 1000);

        return (vehicles || [])
            .map((vehicle = {}) => ({
                station_id: Number(vehicle.station_id),
                latitude: Number(vehicle.latitude),
                longitude: Number(vehicle.longitude),
                altitude: Number(vehicle.altitude) || 0,
                speed: Number(vehicle.speed) || 0,
                heading: Number(vehicle.heading) || 0,
                timestamp: Number(vehicle.timestamp) || nowSeconds
            }))
            .filter(vehicle =>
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
    }

    groupVehiclesByStation(vehicles) {
        const grouped = new Map();
        vehicles.forEach(vehicle => {
            if (!grouped.has(vehicle.station_id)) {
                grouped.set(vehicle.station_id, []);
            }
            grouped.get(vehicle.station_id).push(vehicle);
        });
        return grouped;
    }

    assignStationVehicles(stationId, stationVehicles) {
        const instanceMap = this.stationInstances.get(stationId) || new Map();
        const usedAliases = new Set();
        const assignments = new Map();

        stationVehicles.forEach(vehicle => {
            let matchedAlias = null;
            let minDistance = Number.POSITIVE_INFINITY;

            instanceMap.forEach((info, alias) => {
                if (usedAliases.has(alias)) {
                    return;
                }
                const distance = this.calculateDistanceMeters(
                    info.lat,
                    info.lon,
                    vehicle.latitude,
                    vehicle.longitude
                );
                if (distance < this.duplicateMergeThreshold && distance < minDistance) {
                    minDistance = distance;
                    matchedAlias = alias;
                }
            });

            if (!matchedAlias) {
                matchedAlias = this.generateAlias(stationId, instanceMap);
            }

            instanceMap.set(matchedAlias, {
                lat: vehicle.latitude,
                lon: vehicle.longitude
            });
            usedAliases.add(matchedAlias);
            assignments.set(matchedAlias, vehicle);
        });

        instanceMap.forEach((_, alias) => {
            if (!usedAliases.has(alias)) {
                instanceMap.delete(alias);
            }
        });

        this.stationInstances.set(stationId, instanceMap);
        return assignments;
    }

    generateAlias(stationId, instanceMap = this.stationInstances.get(stationId)) {
        let suffix = 1;
        while (true) {
            const alias = suffix === 1 ? `${stationId}` : `${stationId}#${suffix}`;
            if (!instanceMap || !instanceMap.has(alias)) {
                return alias;
            }
            suffix += 1;
        }
    }

    formatVehicleName(stationId, alias) {
        const parts = alias.split('#');
        if (parts.length > 1) {
            return `ТС #${stationId} · дубликат ${parts[1]}`;
        }
        return `ТС #${stationId}`;
    }

    releaseAlias(alias) {
        const stationId = this.aliasToStationId.get(alias);
        if (!stationId) {
            return;
        }
        const instanceMap = this.stationInstances.get(stationId);
        if (instanceMap) {
            instanceMap.delete(alias);
        }
        this.aliasToStationId.delete(alias);
    }

    calculateDistanceMeters(lat1, lon1, lat2, lon2) {
        const toRad = (value) => (value * Math.PI) / 180;
        const R = 6371000;
        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        }

    getActiveVehicles() {
        return Array.from(this.vehicles.values()).sort((a, b) => {
            if (a.station_id !== b.station_id) {
                return a.station_id - b.station_id;
            }
            return a.alias.localeCompare(b.alias);
        });
    }

    applyVehicles(vehicles) {
        const now = Date.now();
        const grouped = this.groupVehiclesByStation(vehicles);
        const activeAliases = new Set();

        grouped.forEach((stationVehicles, stationId) => {
            const assignments = this.assignStationVehicles(stationId, stationVehicles);
            assignments.forEach((vehicle, alias) => {
                activeAliases.add(alias);

                const lastSeen = this.vehicleLastSeen.get(alias) || 0;
                if (now - lastSeen > this.routeMemoryMs) {
                    this.resetTrail(alias);
                }
                this.vehicleLastSeen.set(alias, now);

                const lastTimestamp = this.lastVehicleTimestamp.get(alias);
                if (vehicle.timestamp && lastTimestamp &&
                    Math.abs(vehicle.timestamp - lastTimestamp) > this.routeGapThresholdSeconds) {
                    this.resetTrail(alias);
                }
                if (vehicle.timestamp) {
                    this.lastVehicleTimestamp.set(alias, vehicle.timestamp);
                }

                const enrichedVehicle = {
                    ...vehicle,
                    alias,
                    station_label: this.formatVehicleName(vehicle.station_id, alias)
                };

                const existing = this.vehicles.get(alias) || {};
                const mergedData = { ...existing, ...enrichedVehicle };
                this.vehicles.set(alias, mergedData);
                this.aliasToStationId.set(alias, stationId);

                this.updateVehicle(alias, mergedData);
        });
        });

        this.cleanupInactiveVehicles(activeAliases, now);

        if (activeAliases.size === 0) {
            this.vehicles.clear();
            this.aliasToStationId.clear();
            this.stationInstances.clear();
        }
    }

    cleanupInactiveVehicles(activeAliases, now = Date.now()) {
        if (!this.vehicleGroup) {
            return;
        }

        this.markers.forEach((marker, alias) => {
            const lastSeen = this.vehicleLastSeen.get(alias) || 0;
            if (!activeAliases.has(alias) || now - lastSeen > this.routeMemoryMs) {
                this.vehicleGroup.removeLayer(marker);
                this.markers.delete(alias);
                this.vehicleLastSeen.delete(alias);
                this.lastVehicleTimestamp.delete(alias);
                this.releaseAlias(alias);
            }
        });

        this.trails.forEach((trail, alias) => {
            const lastSeen = this.vehicleLastSeen.get(alias) || 0;
            if (!activeAliases.has(alias) || now - lastSeen > this.routeMemoryMs) {
                this.vehicleGroup.removeLayer(trail);
                this.trails.delete(alias);
                this.vehicleLastSeen.delete(alias);
                this.lastVehicleTimestamp.delete(alias);
                this.releaseAlias(alias);
            }
        });
    }

    removeStaleVehicles() {
        const now = Date.now();
        const activeAliases = new Set();
        this.vehicles.forEach((_, alias) => {
            const lastSeen = this.vehicleLastSeen.get(alias) || 0;
            if (now - lastSeen <= this.routeMemoryMs) {
                activeAliases.add(alias);
            }
        });
        this.cleanupInactiveVehicles(activeAliases, now);

        if (activeAliases.size === 0) {
            this.vehicles.clear();
        }
    }

    resetTrail(alias) {
        const trail = this.trails.get(alias);
        if (trail) {
            this.vehicleGroup.removeLayer(trail);
            this.trails.delete(alias);
        }
    }

    updateVehicle(alias, vehicleData) {
        this.updateMarker(alias, vehicleData);

        if (this.showTrails) {
            this.updateTrail(alias, vehicleData);
        }
    }

    updateVisibleMarkers(vehicles = this.getActiveVehicles()) {
        if (!this.map) return;

        const bounds = this.map.getBounds();
        if (!bounds) return;

        vehicles
            .filter(vehicle => bounds.contains([vehicle.latitude, vehicle.longitude]))
            .forEach(vehicle => this.updateVehicle(vehicle.alias, vehicle));
    }

    updateMarker(alias, vehicleData) {
        if (!this.vehicleGroup) {
            return;
        }

        const lat = vehicleData.latitude;
        const lon = vehicleData.longitude;

        let marker = this.markers.get(alias);

        if (marker) {
            marker.setLatLng([lat, lon]);
            marker.setPopupContent(this.createPopupContent(vehicleData));
        } else {
            marker = L.marker([lat, lon]);
            marker.bindPopup(this.createPopupContent(vehicleData));
            marker.on('click', () => {
                this.focusVehicle(alias);
            });
            this.vehicleGroup.addLayer(marker);
            this.markers.set(alias, marker);
        }
    }

    createPopupContent(vehicleData) {
        const speedKmh = (vehicleData.speed * 3.6).toFixed(1);
        const timestamp = new Date(vehicleData.timestamp * 1000).toLocaleTimeString();

        return `
            <div class="vehicle-popup">
                <h3>🚗 ${vehicleData.station_label || `ТС #${vehicleData.station_id}`}</h3>
                <div class="details">
                    <div class="detail-item">
                        <div class="detail-label">Скорость</div>
                        <div class="detail-value">${speedKmh} км/ч</div>
                    </div>
                    <div class="detail-item">
                        <div class="detail-label">Направление</div>
                        <div class="detail-value">${vehicleData.heading.toFixed(1)}°</div>
                    </div>
                    <div class="detail-item">
                        <div class="detail-label">Высота</div>
                        <div class="detail-value">${vehicleData.altitude.toFixed(1)} м</div>
                    </div>
                    <div class="detail-item">
                        <div class="detail-label">Время</div>
                        <div class="detail-value">${timestamp}</div>
                    </div>
                </div>
            </div>
        `;
    }

    updateTrail(alias, vehicleData) {
        if (!this.vehicleGroup) {
            return;
        }

        if (!this.trails.has(alias)) {
            const trail = L.polyline([], {
                color: '#3498db',
                weight: 3,
                opacity: 0.7,
                renderer: this.trailRenderer
            });
            this.trails.set(alias, trail);
            this.vehicleGroup.addLayer(trail);
        }

        const trail = this.trails.get(alias);
        const latlng = [vehicleData.latitude, vehicleData.longitude];
        const now = Date.now();

        if (!trail.history) {
            trail.history = [];
        }

        trail.history.push({ latlng, timestamp: now });
        trail.history = trail.history
            .filter(point => (now - point.timestamp) <= this.routeMemoryMs)
            .slice(-this.maxTrailPoints);

        trail.setLatLngs(trail.history.map(point => point.latlng));
    }

    updateTrails() {
        this.trails.forEach((trail, alias) => {
            if (this.showTrails) {
                this.vehicleGroup.addLayer(trail);
            } else {
                this.vehicleGroup.removeLayer(trail);
            }
        });
    }

    updateMarkers() {
        this.markers.forEach((_, alias) => {
            const vehicleData = this.vehicles.get(alias);
            if (vehicleData) {
                this.updateMarker(alias, vehicleData);
            }
        });
    }

    selectVehicle(vehicleKey) {
        this.selectedVehicleKey = vehicleKey;

        document.querySelectorAll('.vehicle-item').forEach(item => {
            item.classList.remove('selected');
        });

        const vehicleElement = document.querySelector(`[data-vehicle-key="${vehicleKey}"]`);
        if (vehicleElement) {
            vehicleElement.classList.add('selected');
        }
    }

    updateVehiclesList(vehicles = this.getActiveVehicles()) {
        this.latestVehicles = vehicles;
        const container = document.getElementById('vehicles-list');
        if (!container) {
            return;
        }

        if (vehicles.length === 0) {
            container.innerHTML = '<div class="no-vehicles">Нет активных ТС</div>';
            return;
        }

        this.scheduleListRender();
    }

    scheduleListRender() {
        if (this.virtualListState.scheduled) {
            return;
        }
        this.virtualListState.scheduled = true;
        requestAnimationFrame(() => {
            this.virtualListState.scheduled = false;
            this.renderVirtualList();
        });
    }

    renderVirtualList() {
        const container = document.getElementById('vehicles-list');
        if (!container) {
            return;
        }
        const vehicles = this.latestVehicles;
        if (!vehicles || vehicles.length === 0) {
            container.innerHTML = '<div class="no-vehicles">Нет активных ТС</div>';
            return;
        }
        const { itemHeight, overscan, scrollTop } = this.virtualListState;
        const viewportHeight = container.clientHeight || 1;
        const visibleCount = Math.ceil(viewportHeight / itemHeight) + overscan * 2;
        const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
        const endIndex = Math.min(vehicles.length, startIndex + visibleCount);
        const offsetY = startIndex * itemHeight;
        const slice = vehicles.slice(startIndex, endIndex);
        const listHtml = slice.map(vehicle => {
            const speedKmh = (vehicle.speed * 3.6).toFixed(1);
            const timestamp = new Date(vehicle.timestamp * 1000).toLocaleTimeString();
            const label = vehicle.station_label || `ТС #${vehicle.station_id}`;
            return `
                <div class="vehicle-item" data-vehicle-key="${vehicle.alias}">
                    <div class="vehicle-header">
                        <span class="vehicle-id">${label}</span>
                        <span class="vehicle-status">Активно</span>
                    </div>
                    <div class="vehicle-details">
                        <div>Скорость: ${speedKmh} км/ч</div>
                        <div>Направление: ${vehicle.heading.toFixed(1)}°</div>
                        <div>Координаты: ${vehicle.latitude.toFixed(6)}, ${vehicle.longitude.toFixed(6)}</div>
                        <div>Время: ${timestamp}</div>
                    </div>
                </div>
            `;
        }).join('');
        container.innerHTML = `
            <div class="virtual-spacer" style="height: ${vehicles.length * itemHeight}px">
                <div class="virtual-window" style="transform: translateY(${offsetY}px)">
                    ${listHtml}
                </div>
            </div>
        `;
        container.querySelectorAll('.vehicle-item').forEach(item => {
            item.addEventListener('click', () => {
                const vehicleKey = item.dataset.vehicleKey;
                this.focusVehicle(vehicleKey);
            });
        });
        this.restoreSelectedVehicle();
    }

    restoreSelectedVehicle() {
        if (!this.selectedVehicleKey) {
            return;
        }
        const element = document.querySelector(`[data-vehicle-key="${this.selectedVehicleKey}"]`);
        if (element) {
            element.classList.add('selected');
        }
    }

    focusVehicle(vehicleKey) {
        const vehicleData = this.vehicles.get(vehicleKey);
        if (!vehicleData || !this.map) {
            return;
        }

        if (!this.markers.has(vehicleKey)) {
            this.updateMarker(vehicleKey, vehicleData);
        }

        this.map.flyTo([vehicleData.latitude, vehicleData.longitude], 16, {
            animate: true,
            duration: 1.2
        });

        this.selectVehicle(vehicleKey);

        const marker = this.markers.get(vehicleKey);
        if (marker) {
            marker.openPopup();
        }

        const container = document.getElementById('vehicles-list');
        if (container && this.latestVehicles.length > 0) {
            const index = this.latestVehicles.findIndex(v => v.alias === vehicleKey);
            if (index >= 0) {
                const targetScroll = index * this.virtualListState.itemHeight;
                this.virtualListState.scrollTop = targetScroll;
                container.scrollTo({
                    top: targetScroll,
                    behavior: 'smooth'
                });
                this.scheduleListRender();
            }
        }
    }

    updateStats(vehicles = this.getActiveVehicles()) {
        try {
            const count = vehicles.length;
            document.getElementById('active-vehicles').textContent = count;

            const vehiclesCountElement = document.getElementById('vehicles-count');
            if (vehiclesCountElement) {
                vehiclesCountElement.textContent = `Транспортных средств: ${count}`;
            }

            const avgSpeed = count > 0
                ? vehicles.reduce((sum, v) => sum + v.speed, 0) / count
                : 0;
            document.getElementById('avg-speed').textContent = `${(avgSpeed * 3.6).toFixed(1)} км/ч`;

            const timeString = new Date().toLocaleTimeString();
            const lastUpdateElement = document.getElementById('last-update');
            if (lastUpdateElement) {
                lastUpdateElement.textContent = `Последнее обновление: ${timeString}`;
            }
            const lastUpdateTimeElement = document.getElementById('last-update-time');
            if (lastUpdateTimeElement) {
                lastUpdateTimeElement.textContent = timeString;
            }
        } catch (error) {
            console.error('❌ Ошибка обновления статистики:', error);
        }
    }

    updateConnectionStatus() {
        const statusElement = document.getElementById('connection-status');

        if (this.isConnected) {
            statusElement.textContent = '🟢 Подключен';
            statusElement.className = 'status-indicator connected';
        } else {
            statusElement.textContent = '🔴 Отключен';
            statusElement.className = 'status-indicator disconnected';
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {

    setTimeout(() => {
        window.v2xMonitor = new V2XMonitor();
    }, 100);
});

