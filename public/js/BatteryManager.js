/**
 * BatteryManager
 * Handles motorcycle battery state, consumption logic, and range calculation.
 */
class BatteryManager {
    constructor() {
        this.MAX_RANGE_KM = 125;
        this.currentBattery = 85.0; // Initial percentage
        this.lastUpdateTime = performance.now();
        this.mode = 'normal'; // 'eco' or 'normal'
    }

    /**
     * Sets the ride mode for battery drain calculation.
     * @param {string} mode - 'eco' or 'normal'
     */
    setMode(mode) {
        this.mode = mode;
    }

    get percent() {
        return this.currentBattery;
    }

    /**
     * Updates the battery level based on current speed.
     * @param {number} currentSpeedMs - Speed in meters per second
     * @param {number} timestamp - Current performance.now() timestamp
     */
    update(currentSpeedMs, timestamp) {
        const deltaTimeSeconds = (timestamp - this.lastUpdateTime) / 1000;
        this.lastUpdateTime = timestamp;

        if (deltaTimeSeconds <= 0) return;

        // --- Consumption Logic ---
        // Base idle drain: 0.1% per hour approx
        let drainPerSecond = 0.00003;

        // Speed-based drain (non-linear simulation)
        // At max speed (26.4 m/s), 100% battery lasts ~1.5 hours (5400s)
        // 100 / 5400 = 0.0185 % per second
        if (currentSpeedMs > 0.1) {
            const speedRatio = currentSpeedMs / 25.0; // Ather 450 Apex top speed
            // Higher speeds drain exponentially more (simulating wind resistance/power curve)
            // INCREASED: 0.018 -> 0.025 for realistic high-speed drain
            drainPerSecond += (speedRatio * speedRatio) * 0.025;
        }

        // Eco mode reduces drain by 40%
        if (this.mode === 'eco') {
            drainPerSecond *= 0.6;
        }

        this.currentBattery -= drainPerSecond * deltaTimeSeconds;
        if (this.currentBattery < 0) this.currentBattery = 0;
    }

    /**
     * @returns {number} Estimated remaining range in kilometers
     */
    getRemainingKms() {
        return (this.MAX_RANGE_KM * (this.currentBattery / 100));
    }

    /**
     * @returns {number} Rounded battery percentage
     */
    getBatteryPercent() {
        return Math.round(this.currentBattery);
    }
}
