require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const path = require('path');
const ioClient = require('socket.io-client');
const GeminiManager = require('./GeminiManager');

// 1. Web Server (Express) - Port 3000
const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

app.get('/config', (req, res) => {
    res.json({
        mapId: process.env.GOOGLE_MAPS_MAP_ID,
        apiKey: process.env.GOOGLE_MAPS_API_KEY
    });
});

// 2. Bridge Socket Server (Socket.IO) - Attached to Express on Port 3000
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

io.on('connection', (socket) => {
    console.log(`[Bridge Server] New client connected: ${socket.id}`);
    console.log(`[DEBUG] Map Client Connected to Socket 3000`); // Keeps log compatibility for user

    socket.on('disconnect', () => {
        console.log(`[Bridge Server] Client disconnected: ${socket.id}`);
    });

    socket.on('bridge:message', (msg) => {
        handleBridgeMessage(msg);
    });
});

// 3. Gemini Init
const gemini = new GeminiManager(process.env.GEMINI_API_KEY);

// 4. ProtoPie Connection (Socket.IO Client) - Port 9981
const ppSocket = ioClient('http://127.0.0.1:9981', {
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000
});

ppSocket.on('connect', () => {
    console.log('[ProtoPie] Connected to ProtoPie Connect (127.0.0.1:9981)');
});

ppSocket.on('disconnect', () => {
    console.log('[ProtoPie] Disconnected from ProtoPie Connect');
});

ppSocket.on('ppMessage', async (data) => {
    if (data.messageId === 'voiceTranscript') {
        const transcript = data.value;
        console.log(`[ProtoPie Voice RX]: ${transcript}`);

        const aiResponse = await gemini.processTranscript(transcript);
        handleAIResponse(aiResponse);
    }

    if (data.messageId === 'BATTERY_STATUS' && data.value === 'LOW') {
        console.log('[Bridge] Proactive Alert: Battery is LOW. Injecting Context...');
        const aiResponse = await gemini.processTranscript("SYSTEM_ALERT: BATTERY_LOW");
        handleAIResponse(aiResponse);
    }
});

/**
 * Handles the unified AI output for Navigation and TTS
 */
function handleAIResponse(response) {
    if (!response) return;

    const { state, action, voiceResponse, data } = response;

    // 1. TTS Relay to ProtoPie
    if (voiceResponse && ppSocket.connected) {
        ppSocket.emit('ppMessage', { messageId: 'assistant_voice', value: voiceResponse });
        console.log(`[Bridge -> TTS]: ${voiceResponse}`);
    }

    // 2. Action Routing
    if (action === 'NAV_TO' && data) {
        console.log('[DEBUG] Validating AI Payload: ', JSON.stringify(data));
        const dest = data.destination;
        const name = dest || 'your destination';

        if (dest) {
            io.emit('bridge:command', {
                type: 'NAV_TO',
                payload: dest,
                state: state // Pass state (e.g., LOW_BATTERY_ALERT) for coordinate-based routing
            });
            console.log('[DEBUG] Bridge directing map to: ' + dest);
            console.log('[DEBUG] Route payload sent to Map: ' + dest);

            try {
                if (ppSocket.connected) {
                    ppSocket.emit('ppMessage', {
                        messageId: 'DESTINATION_STATUS',
                        value: `Re-routing to ${name}...`
                    });
                }
            } catch (err) {
                console.error('[DEBUG ERROR] Failed to send to ProtoPie:', err.message);
            }
        }
    } else if (action === 'FIND_CHARGING') {
        io.emit('bridge:command', { type: 'FIND_CHARGING', state: state });
    } else if (action === 'CANCEL_NAV') {
        io.emit('bridge:command', { type: 'CANCEL_NAV', state: state });
    }
}

async function handleBridgeMessage(message) {
    const { type, payload } = message;

    if (type === 'TRIGGER_BATTERY_LOW') {
        console.log('[Bridge] Battery Low Triggered. Requesting AI Voice Query...');
        const aiResponse = await gemini.processTranscript("SYSTEM_ALERT: BATTERY_LOW");
        handleAIResponse(aiResponse);
    }

    if (type === 'CHARGER_FOUND') {
        const { name } = payload;
        console.log(`[Bridge] Map found: ${name}. Informing AI...`);
        const aiResponse = await gemini.processTranscript(`CHARGER_FOUND: ${name}`);
        handleAIResponse(aiResponse);
    }

    if (type === 'NO_CHARGER_FOUND') {
        console.log('[Bridge] Map found no chargers. Informing AI...');
        const aiResponse = await gemini.processTranscript(`NO_CHARGER_FOUND`);
        handleAIResponse(aiResponse);
    }

    if (type === 'SPEED_UPDATE') {
        if (ppSocket.connected) {
            ppSocket.emit('ppMessage', { messageId: 'speed_data', value: payload.toString() });
        }
    }

    if (type === 'BATTERY_UPDATE') {
        if (ppSocket.connected) {
            ppSocket.emit('ppMessage', { messageId: 'battery_range', value: payload.range.toString() });
            ppSocket.emit('ppMessage', { messageId: 'battery_percent', value: payload.percent.toString() });
        }
    }
}

// 5. Serial Logic — Auto-detect with reconnection
let activePort = null;
const SCAN_INTERVAL = 3000; // Scan for Arduino every 3 seconds when disconnected

async function findArduinoPort() {
    try {
        const ports = await SerialPort.list();
        return ports.find(p =>
            (p.manufacturer && p.manufacturer.toLowerCase().includes('arduino')) ||
            (p.path && p.path.toLowerCase().includes('usbmodem'))
        );
    } catch (err) {
        console.error('[Serial] Error listing ports:', err.message);
        return null;
    }
}

function connectToPort(portPath) {
    const port = new SerialPort({
        path: portPath,
        baudRate: parseInt(process.env.BAUD_RATE, 10) || 9600,
        autoOpen: false,
    });

    port.open((err) => {
        if (err) {
            console.error(`[Serial] Error opening ${portPath}:`, err.message);
            activePort = null;
            return;
        }
        console.log(`[Serial] Connected to Arduino on ${portPath}`);
        activePort = port;
    });

    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));

    parser.on('data', (data) => {
        const cleanData = data.trim();
        if (cleanData.includes(':')) {
            const [tag, value] = cleanData.split(':');

            // Forward to Map (via Socket.io)
            io.emit('bridge:command', { type: 'serial-data', tag, value });

            // Forward to ProtoPie based on tag
            if (tag === 'speed' && ppSocket.connected) {
                ppSocket.emit('ppMessage', { messageId: 'speed_data', value: value });
            }
            if (tag === 'mode' && ppSocket.connected) {
                ppSocket.emit('ppMessage', { messageId: 'ride_mode', value: value });
            }
            if (tag === 'button' && ppSocket.connected) {
                if (value === 'pressed') {
                    ppSocket.emit('ppMessage', { messageId: 'voice_active', value: '1' });
                } else if (value === 'released') {
                    ppSocket.emit('ppMessage', { messageId: 'voice_active', value: '0' });
                }
            }
        }
    });

    port.on('close', () => {
        console.log('[Serial] Arduino disconnected');
        activePort = null;
    });

    port.on('error', (err) => {
        console.error('[Serial] Port error:', err.message);
        activePort = null;
    });
}

// Scan loop: finds and connects to Arduino, retries when disconnected
setInterval(async () => {
    if (activePort && activePort.isOpen) return; // Already connected

    const arduino = await findArduinoPort();
    if (arduino) {
        console.log(`[Serial] Auto-detected Arduino at: ${arduino.path}`);
        connectToPort(arduino.path);
    }
}, SCAN_INTERVAL);

// Initial scan on startup
(async () => {
    const arduino = await findArduinoPort();
    if (arduino) {
        console.log(`[Serial] Auto-detected Arduino at: ${arduino.path}`);
        connectToPort(arduino.path);
    } else {
        console.log('[Serial] No Arduino found. Scanning every 3s...');
    }
})();

// 6. Terminal Commands (Simulation)
process.stdin.setEncoding('utf8');
process.stdin.on('data', (data) => {
    const cmd = data.trim();
    if (cmd === 'test-find') {
        console.log('[Simulation] Forcing FIND_CHARGING sequence...');
        io.emit('bridge:command', { type: 'FIND_CHARGING' });
    }
});

// 7. Start Server
server.listen(PORT, '0.0.0.0', () => {
    const localIP = getLocalIP();
    console.log('\n' + '='.repeat(40));
    console.log(`[HMI] SYSTEM READY`);
    console.log(`[HMI] Local:   http://localhost:${PORT}`);
    console.log(`[HMI] Network: http://${localIP}:${PORT}`);
    console.log('='.repeat(40) + '\n');
    console.log(`[Bridge Server] Running on port ${PORT} (Socket.io attached)`);
    console.log(`[Simulation] Type 'test-find' + Enter to simulate battery-low search.`);
});

/**
 * Utility to get Local IP Address for remote access
 */
function getLocalIP() {
    const { networkInterfaces } = require('os');
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    return '0.0.0.0';
}
