let map;
let marker;
let directionsRenderer; // Visual Directions Manager
let routePolyline; // Custom Polyline for solid rendering
let bridgeSocket; // Single Socket.io connection to bridge
let tempMarkers = []; // Track search result markers

function removeTempMarkers() {
    tempMarkers.forEach(m => m.setMap(null));
    tempMarkers = [];
}

function clearNavigation() {
    console.log('[HMI] Navigation Cleared');
    pathFollower.setPath([]);
    removeTempMarkers();
    if (directionsRenderer) directionsRenderer.setDirections({ routes: [] });
    if (routePolyline) routePolyline.setMap(null);
}

const state = {
    currentSpeed: 0,
    targetSpeed: 0,
    brakeFactor: 0.5,
    targetHeading: 0,
    lastConsumedPointIndex: 0,
    cameraHeading: 0,
    cameraCenter: { lat: 34.0407, lng: -118.2468 },
    lastBroadcastTime: 0,
    lastSpeedBroadcastTime: 0,
    isWarningActive: false,
    lastFoundChargerLocation: null,
    hasTriggeredBatteryVoice: false,
    lastBatteryBroadcastTime: 0,
    rideMode: 'normal'
};

// --- Message & External Control Logic ---
window.addEventListener('message', (event) => {
    const data = event.data;
    if (data.type === 'FIND_CHARGING') {
        console.log('[Map] Received FIND_CHARGING command via window.message');
        findNearestCharger();
    }
});

// --- PathFollower Class ---
// Encapsulates the logic for crawling along a polyline
class PathFollower {
    constructor() {
        this.pathPoints = []; // Flattened array of LatLng
        this.totalDistance = 0;
        this.currentDistance = 0;
        this.currentIndex = 0; // Segment index optimization
    }

    setPath(path) {
        this.pathPoints = path;
        this.totalDistance = this.calculateTotalDistance();
        this.currentDistance = 0;
        this.currentIndex = 0;
    }

    calculateTotalDistance() {
        let dist = 0;
        for (let i = 0; i < this.pathPoints.length - 1; i++) {
            dist += google.maps.geometry.spherical.computeDistanceBetween(
                this.pathPoints[i],
                this.pathPoints[i + 1]
            );
        }
        return dist;
    }

    getRemainingDistance() {
        return Math.max(0, this.totalDistance - this.currentDistance);
    }

    // Move by delta meters and return the new state { position, heading, index }
    move(deltaMeters) {
        if (this.pathPoints.length < 2) return null;

        this.currentDistance += deltaMeters;

        // Clamp to path bounds
        if (this.currentDistance < 0) this.currentDistance = 0;

        return this.getPositionAtDistance(this.currentDistance);
    }

    getPositionAtDistance(targetDist) {
        let distSoFar = 0;

        for (let i = 0; i < this.pathPoints.length - 1; i++) {
            const start = this.pathPoints[i];
            const end = this.pathPoints[i + 1];
            const segDist = google.maps.geometry.spherical.computeDistanceBetween(start, end);

            // If target is within this segment
            if (distSoFar + segDist >= targetDist) {
                const ratio = segDist > 0 ? (targetDist - distSoFar) / segDist : 0;

                const newPos = google.maps.geometry.spherical.interpolate(start, end, ratio);
                const heading = google.maps.geometry.spherical.computeHeading(start, end);

                this.currentIndex = i;

                return {
                    position: newPos,
                    heading: heading,
                    index: i
                };
            }
            distSoFar += segDist;
        }

        // End of Path
        return {
            position: this.pathPoints[this.pathPoints.length - 1],
            heading: 0,
            index: this.pathPoints.length - 1
        };
    }
}

const pathFollower = new PathFollower();


async function initMap() {
    console.log('[HMI] Initializing Map...');
    const mapId = window.GOOGLE_MAPS_MAP_ID;

    if (!mapId) {
        console.error('[HMI] Map ID not found.');
        return;
    }

    const { Map } = await google.maps.importLibrary("maps");
    const { AdvancedMarkerElement } = await google.maps.importLibrary("marker");

    // Downtown LA Baseline
    const startPos = { lat: 34.0407, lng: -118.2468 };

    map = new Map(document.getElementById("map"), {
        zoom: 18,
        center: startPos,
        mapId: mapId,
        tilt: 45,
        heading: 0,
        disableDefaultUI: true,
    });

    directionsRenderer = new google.maps.DirectionsRenderer({
        map: map,
        suppressMarkers: true, // Keep your custom bike marker visible
        suppressPolylines: true, // We draw our own solid polyline
    });

    routePolyline = new google.maps.Polyline({
        map: map,
        strokeColor: '#007AFF', // Solid iOS Blue
        strokeWeight: 10,
        strokeOpacity: 1.0,
        icons: [] // Ensure no dash pattern
    });

    marker = new AdvancedMarkerElement({
        map: map,
        position: startPos,
        title: "Motorbike",
    });

    // Physics & Camera State
    state.cameraCenter = { lat: startPos.lat, lng: startPos.lng };

    const batteryManager = new BatteryManager(); // Local instance

    // Start Animation Loop (Idle State)
    console.log('[HMI] Starting Animation Loop...');
    requestAnimationFrame((timestamp) => animate(timestamp, state, batteryManager));

    // CRITICAL: Connect ONLY after map/marker exist
    console.log('[HMI] Connecting to Bridge...');
    connectBridgeSocket();
}

// --- Animation Loop ---
function animate(timestamp, state, batteryManager) {
    if (map && marker) {

        // 0. Battery Update
        batteryManager.setMode(state.rideMode);
        batteryManager.update(state.currentSpeed, timestamp);

        // 1. Physics Update (if path exists or just speed)
        if (pathFollower.pathPoints.length > 0) {
            if (state.currentSpeed < state.targetSpeed) {
                // Non-linear Acceleration "Instant Torque" Curve
                // Ather 450 Apex top speed: 25 m/s (90 km/h)
                const maxSpeed = 25.0;
                const ratio = Math.min(state.currentSpeed / maxSpeed, 1.0);
                const acceleration = 0.6 * (1 - (ratio * ratio * 0.8));
                state.currentSpeed += acceleration;
                if (state.currentSpeed > state.targetSpeed) state.currentSpeed = state.targetSpeed;
            } else if (state.currentSpeed > state.targetSpeed) {
                state.currentSpeed -= state.brakeFactor;
                if (state.currentSpeed < state.targetSpeed) state.currentSpeed = state.targetSpeed;
            }
        } else {
            // Idle/No-route physics (brake to stop)
            state.currentSpeed *= 0.95;
            if (state.currentSpeed < 0.1) state.currentSpeed = 0;
        }

        if (state.currentSpeed < 0) state.currentSpeed = 0;

        const currentKmh = Math.round(state.currentSpeed * 3.6);
        updateSpeed(currentKmh);

        // 1.5 Broadcast Speed to Bridge (Throttled 100ms)
        if (bridgeSocket && bridgeSocket.connected) {
            if (timestamp - state.lastSpeedBroadcastTime > 100) {
                bridgeSocket.emit('bridge:message', { type: 'SPEED_UPDATE', payload: currentKmh });
                state.lastSpeedBroadcastTime = timestamp;
            }
        }

        // 2. Path Snapping / Movement
        if (state.currentSpeed > 0.1 && pathFollower.pathPoints.length > 0) {
            const distancePerFrame = state.currentSpeed / 60;
            const snaptPos = pathFollower.move(distancePerFrame);

            if (snaptPos) {
                marker.position = snaptPos.position;
                if (snaptPos.heading !== undefined) {
                    state.targetHeading = snaptPos.heading;
                }
            }
        }

        // 3. Camera Smoothing (Advanced Physics)
        let dynamicSmoothing = 0.05 - (state.currentSpeed / 80) * 0.04;
        if (dynamicSmoothing < 0.01) dynamicSmoothing = 0.01;

        const currentLat = state.cameraCenter.lat;
        const currentLng = state.cameraCenter.lng;

        const targetLat = marker.position.lat;
        const targetLng = marker.position.lng;

        const newLat = currentLat + (targetLat - currentLat) * dynamicSmoothing;
        const newLng = currentLng + (targetLng - currentLng) * dynamicSmoothing;
        state.cameraCenter = { lat: newLat, lng: newLng };

        let diff = state.targetHeading - state.cameraHeading;
        while (diff < -180) diff += 360;
        while (diff > 180) diff -= 360;

        state.cameraHeading += diff * dynamicSmoothing;
        state.cameraHeading = (state.cameraHeading + 360) % 360;

        // Dynamic Zoom (Smooth Transition: 16 stationary to 19 at cruising speed)
        const targetZoom = state.currentSpeed > 2 ? 19 : 16;
        const currentZoom = map.getZoom() || 16;
        const newZoom = currentZoom + (targetZoom - currentZoom) * 0.05;

        // Dynamic Tilt (Proportional Cinematic View)
        const dynamicTilt = 45 + (state.currentSpeed / 25.0) * 25; // Tilt up to 70 degrees

        map.moveCamera({
            center: state.cameraCenter,
            heading: state.cameraHeading,
            tilt: dynamicTilt,
            zoom: newZoom
        });

        // 4. Bridge Updates
        if (bridgeSocket && bridgeSocket.connected) {
            // 5. Broadcast Battery & Range Alerts (Every 1000ms)
            if (timestamp - state.lastBatteryBroadcastTime > 1000) {
                const rangeKms = batteryManager.getRemainingKms();
                const routeDistKms = pathFollower.getRemainingDistance() / 1000;

                // Range Alert Logic
                if (routeDistKms > 0 && rangeKms < routeDistKms) {
                    // Send trigger to bridge for AI Voice Query (Proactive Feedback)
                    if (!state.hasTriggeredBatteryVoice) {
                        bridgeSocket.emit('bridge:message', { type: 'TRIGGER_BATTERY_LOW' });
                        state.hasTriggeredBatteryVoice = true; // Only trigger once per alert
                    }

                    console.warn(`[Battery] Range Alert! Range: ${Math.round(rangeKms)}km, Need: ${routeDistKms.toFixed(1)}km`);
                } else {
                    state.hasTriggeredBatteryVoice = false;
                }

                // --- Sync Live Battery & Range Telemetry ---
                const currentRange = Math.round(rangeKms);
                const currentPercent = Math.round(batteryManager.percent || 0);
                bridgeSocket.emit('bridge:message', {
                    type: 'BATTERY_UPDATE',
                    payload: { range: currentRange, percent: currentPercent }
                });

                state.lastBatteryBroadcastTime = timestamp;
            }
        }
    }
    requestAnimationFrame((ts) => animate(ts, state, batteryManager));
}

function connectBridgeSocket() {
    console.log('[HMI] Connecting to Bridge on port 3000...');

    if (typeof io !== 'undefined') {
        bridgeSocket = io(`http://localhost:3000`);

        bridgeSocket.on('connect', () => {
            console.log('[HMI] Bridge Connected');
            logStatus('Bridge Connected');

            // Visual feedback: Turn Start Button Green
            const startBtn = document.getElementById('start-button');
            if (startBtn) {
                startBtn.style.background = '#4CAF50';
                startBtn.style.color = 'white';
            }
        });

        bridgeSocket.on('disconnect', () => {
            console.log('[HMI] Disconnected from Bridge');
            logStatus('Bridge Disconnected');
        });

        bridgeSocket.on('connect_error', (err) => {
            console.warn('[HMI] Bridge connection failed:', err.message);
        });

        bridgeSocket.on('bridge:command', (command) => {
            handleBridgeCommand(command);
        });

        // Override send function for external use
        window.sendBridgeMessage = (msg) => {
            if (bridgeSocket && bridgeSocket.connected) {
                bridgeSocket.emit('bridge:message', JSON.parse(msg));
            } else {
                console.warn('[HMI] Bridge not connected, message not sent:', msg);
            }
        };

    } else {
        console.warn('[HMI] Socket.IO library not loaded.');
    }

    // Auto-connect if user already clicked 'Start System' before script loaded
    if (window.pendingPPConnect) {
        console.log('[HMI] Handling deferred ProtoPie connection...');
        connectBridgeSocket(); // Re-call to ensure connection if needed
        window.pendingPPConnect = false;
    }
}

function handleBridgeCommand(data) {
    try {
        if (data.type === 'serial-data') {
            const { tag, value } = data;
            if (tag === 'speed') {
                const pct = parseInt(value, 10);  // 0–100
                // Ather 450 Apex: Normal 90 km/h (25 m/s), Eco 45 km/h (12.5 m/s)
                const maxSpeedMs = state.rideMode === 'eco' ? 12.5 : 25.0;
                state.targetSpeed = (pct / 100) * maxSpeedMs;
                state.brakeFactor = pct < 5 ? 1.0 : 0.05;  // Quick stop when throttle released
            }
            if (tag === 'mode') {
                state.rideMode = value;  // 'eco' or 'normal'
                console.log(`[HMI] Ride mode: ${value}`);
            }
        }

        // NAV_TO Command from Gemini
        if (data.type === 'NAV_TO') {
            let destination = data.payload;

            // Re-route fallback to Coordinates for Battery Alerts
            if (data.state === 'LOW_BATTERY_ALERT' && window.lastFoundChargerLocation) {
                destination = {
                    lat: window.lastFoundChargerLocation.lat(),
                    lng: window.lastFoundChargerLocation.lng()
                };
                console.log('[HMI] Snapping to exact coordinates for charger.');
            }

            console.log('[DEBUG] Map received NAV_TO for: ', destination);
            if (!destination) {
                console.error('[DEBUG ERROR] Received NAV_TO command with empty payload!');
                return;
            }
            calculateAndDisplayRoute(destination);
        }

        // FIND_CHARGING Command from Gemini (WebSocket relay)
        if (data.type === 'FIND_CHARGING') {
            console.log('[HMI] Triggering Charger Search...');
            findNearestCharger();
        }

        // CANCEL_NAV Command from Gemini
        if (data.type === 'CANCEL_NAV') {
            clearNavigation();
        }
    } catch (err) {
        console.error('[HMI] Error handling bridge command:', err.message);
    }
}

async function calculateAndDisplayRoute(destination) {
    const { DirectionsService } = await google.maps.importLibrary("routes");
    const ds = new DirectionsService();

    console.log('[HMI EXECUTING] Directions request for: ', destination);
    removeTempMarkers(); // Clear old pins immediately

    const request = {
        origin: marker.position,
        destination: destination,
        travelMode: google.maps.TravelMode.TWO_WHEELER
    };

    ds.route(request, (result, status) => {
        console.log('[DEBUG] Google Directions (TWO_WHEELER):', status);

        if (status === 'OK') {
            renderRoute(result, destination);
        } else if (status === 'NOT_FOUND' || status === 'ZERO_RESULTS') {
            console.warn('[HMI] TWO_WHEELER failed. Trying DRIVING mode fallback...');
            request.travelMode = google.maps.TravelMode.DRIVING;

            ds.route(request, (altResult, altStatus) => {
                if (altStatus === 'OK') {
                    console.log('[HMI] DRIVING fallback success.');
                    renderRoute(altResult, destination);
                } else {
                    console.warn('[HMI] DRIVING and TWO_WHEELER failed. Trying WALKING fallback...');
                    request.travelMode = google.maps.TravelMode.WALKING;

                    ds.route(request, (finalResult, finalStatus) => {
                        if (finalStatus === 'OK') {
                            console.log('[HMI] WALKING fallback success.');
                            renderRoute(finalResult, destination);
                        } else {
                            console.error('[DEBUG ERROR] All routing failed (including WALKING):', finalStatus);
                            alert('MAP ERROR: No path found for any mode.');
                        }
                    });
                }
            });
        } else {
            console.error('[DEBUG ERROR] Directions failed due to:', status);
            alert('MAP ERROR: ' + status);
        }
    });
}

function renderRoute(result, destination) {
    const route = result.routes[0];

    // Render Visual Path & Fit View with 200ms delay for WebGL initialization
    setTimeout(() => {
        if (directionsRenderer) {
            directionsRenderer.setDirections(result);
            map.fitBounds(route.bounds);

            // Force Solid Persistence & Visibility
            if (routePolyline) {
                routePolyline.setOptions({
                    strokeColor: '#007AFF',
                    strokeWeight: 14, // Increased for high-speed visibility
                    strokeOpacity: 1.0,
                    zIndex: 1000, // Guaranteed top layer
                    icons: [] // Ensure no dashed patterns
                });
            }
            console.log('[HMI] Visual route rendered with high visibility sync');
        }
    }, 200);

    // Center the map on the new route
    if (route.legs && route.legs.length > 0) {
        map.setCenter(route.legs[0].start_location);
    }

    // Initialize Follower Logic Points
    const logicPoints = [];
    route.legs.forEach(leg => {
        leg.steps.forEach(step => {
            step.path.forEach(pt => {
                logicPoints.push(pt);
            });
        });
    });

    if (routePolyline) {
        routePolyline.setMap(null); // Clear old
        routePolyline.setPath(logicPoints);
        routePolyline.setMap(map);
    }

    pathFollower.setPath(logicPoints);
    console.log(`[HMI] Route Set and Rendered to: ${JSON.stringify(destination)}`);
}

let isSearching = false; // Debounce flag for charger searches

async function findNearestCharger() {
    if (isSearching) {
        console.log('[HMI] Search already in progress, ignoring duplicate request.');
        return;
    }
    isSearching = true;

    try {
        const { Place, SearchNearbyRankPreference } = await google.maps.importLibrary("places");
        const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary("marker");

        removeTempMarkers();

        const request = {
            // New searchNearby syntax (v3.54+)
            locationRestriction: {
                center: marker.position,
                radius: 5000,
            },
            includedPrimaryTypes: ['electric_vehicle_charging_station'],
            maxResultCount: 5,
            rankPreference: SearchNearbyRankPreference.DISTANCE,
            fields: ['displayName', 'location', 'formattedAddress']
        };

        console.log('[HMI] Search Request:', request);
        const { places } = await Place.searchNearby(request);

        if (places && places.length > 0) {
            const topResult = places[0];
            const name = topResult.displayName;
            const location = topResult.location;

            console.log(`[HMI] Found Hub: ${name}`);

            // Persist location for confirmation flow (Step 4)
            window.lastFoundChargerLocation = location;

            const pinGreen = new PinElement({
                background: "#4CAF50",
                borderColor: "#388E3C",
                glyphColor: "white",
            });

            const chargerMarker = new AdvancedMarkerElement({
                map: map,
                position: location,
                title: name,
                content: pinGreen.element
            });
            tempMarkers.push(chargerMarker);

            // Report back to Bridge (WebSocket)
            if (bridgeSocket && bridgeSocket.connected) {
                bridgeSocket.emit('bridge:message', {
                    type: 'CHARGER_FOUND',
                    payload: { name: name, lat: location.lat(), lng: location.lng() }
                });
            }
        }
        else {
            console.warn('[HMI] No chargers found nearby.');
            if (bridgeSocket && bridgeSocket.connected) {
                bridgeSocket.emit('bridge:message', { type: 'NO_CHARGER_FOUND' });
            }
        }
    } catch (err) {
        console.error('[HMI] Modern Search Failure:', err.message);
        if (bridgeSocket && bridgeSocket.connected) {
            bridgeSocket.emit('bridge:message', { type: 'NO_CHARGER_FOUND' });
        }
    } finally {
        isSearching = false;
    }
}

function updateSpeed(speed) {
    const speedEl = document.getElementById('speed-value');
    if (speedEl) {
        speedEl.innerText = speed;
    }
}

function logStatus(msg) {
    const list = document.getElementById('log-list');
    if (list) {
        const item = document.createElement('li');
        item.innerText = msg;
        list.prepend(item);
        if (list.children.length > 5) {
            list.removeChild(list.lastChild);
        }
    } else {
        console.log(`[System Log]: ${msg}`);
    }
}

const checkGoogle = setInterval(() => {
    if (window.google && window.google.maps) {
        clearInterval(checkGoogle);
        initMap();
    }
}, 100);
